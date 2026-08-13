/**
 * WebRTC audio call lifecycle — relay-only ICE, DTLS-SRTP E2EE, ephemeral keys.
 *
 * Media paths:
 * - Web preview (`expo start --web`): browser RTCPeerConnection + getUserMedia
 * - Native prebuild (`expo run:*`): react-native-webrtc
 * - Expo Go: encrypted signaling only (no native WebRTC module)
 *
 * Signaling rules:
 * - Offer / ICE may arrive before ring (async decrypt race) — they are queued.
 * - Callee answers only after explicit accept (mic permission / user gesture on web).
 */
import type { IdentityKeypair } from '../crypto';
import { wipeBytes } from '../crypto/bytes';
import { ensureRelaySubscribed } from '../network/messaging';

import {
  createOutgoingCallContext,
  sendCallSignal,
  subscribeCallSignals,
  type CallSignalPayload,
  type DecryptedCallSignal,
  type OutgoingCallContext,
} from './callSignaling';
import {
  buildRtcConfigurationAsync,
  isRelayOnlyIce,
  turnConnectivityHintFr,
} from './turnConfig';
import {
  ANONYMIZATION_MODES,
  createVoiceAnonymizer,
  type AnonymizationMode,
  type AnonymizerPipeline,
} from './voiceAnonymizer';
import {
  createPeerConnection,
  getUserAudioStream,
  isWebRtcNativeAvailable,
  type PlatformMediaStream,
  type PlatformPeerConnection,
} from './webrtcPlatform';

export type CallRole = 'caller' | 'callee';

export type CallState =
  | 'idle'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'failed';

export type CallSessionSnapshot = {
  state: CallState;
  role: CallRole | null;
  callId: string | null;
  conversationId: string | null;
  peerFingerprint: string | null;
  connectionState: RTCPeerConnectionState | 'simulated';
  nativeAvailable: boolean;
  relayOnly: boolean;
  anonymizationMode: AnonymizationMode;
  anonymizerStatus: string;
  anonymizerIsStub: boolean;
  remoteStream: PlatformMediaStream | null;
  error: string | null;
};

type StateListener = (snapshot: CallSessionSnapshot) => void;

const HANDLED_NONCE_CAP = 64;

export class WebRtcCallSession {
  private identity: IdentityKeypair | null = null;
  private ctx: OutgoingCallContext | null = null;
  private role: CallRole | null = null;
  private state: CallState = 'idle';
  private pc: PlatformPeerConnection | null = null;
  private anonymizer: AnonymizerPipeline | null = null;
  private remoteStream: PlatformMediaStream | null = null;
  private anonymizationMode: AnonymizationMode = 'synthetic';
  private error: string | null = null;
  private connectionState: RTCPeerConnectionState | 'simulated' = 'new';
  private listeners = new Set<StateListener>();
  private unsubSignals: (() => void) | null = null;
  private ephemeralMaterial: Uint8Array[] = [];
  /** Callee must tap Répondre before we createAnswer (mic / user-gesture). */
  private calleeAccepted = false;
  private pendingOffer: RTCSessionDescriptionInit | null = null;
  private pendingRemoteIce: RTCIceCandidateInit[] = [];
  /** Offers that arrived before ring set ctx (async decrypt race). */
  private earlyOffers = new Map<string, RTCSessionDescriptionInit>();
  private earlyIce = new Map<string, RTCIceCandidateInit[]>();
  private handledNonces: string[] = [];
  private iceWatchTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private remoteDescriptionSet = false;
  private iceRestartAttempts = 0;
  private iceRestartInFlight = false;
  private everConnected = false;

  attachIdentity(identity: IdentityKeypair): void {
    this.identity = identity;
    if (!this.unsubSignals) {
      this.unsubSignals = subscribeCallSignals((signal) => this.handleSignal(signal));
    }
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  snapshot(): CallSessionSnapshot {
    return {
      state: this.state,
      role: this.role,
      callId: this.ctx?.callId ?? null,
      conversationId: this.ctx?.conversationId ?? null,
      peerFingerprint: this.ctx?.peerFingerprint ?? null,
      connectionState: this.connectionState,
      nativeAvailable: isWebRtcNativeAvailable,
      relayOnly: isRelayOnlyIce(),
      anonymizationMode: this.anonymizationMode,
      anonymizerStatus: this.anonymizer?.status.stageLabel ?? '—',
      anonymizerIsStub: this.anonymizer?.status.isStub ?? false,
      remoteStream: this.remoteStream,
      error: this.error,
    };
  }

  async startOutgoingCall(conversationId: string): Promise<void> {
    if (!this.identity) {
      throw new Error('Identité requise.');
    }
    this.teardownMediaOnly();
    this.ctx = await createOutgoingCallContext(this.identity, conversationId);
    this.role = 'caller';
    this.calleeAccepted = true;
    this.setState('ringing');
    await ensureRelaySubscribed(this.identity);
    await this.ensurePeerConnection();
    await sendCallSignal(this.identity, this.ctx, 'ring', {
      anonymizationMode: this.anonymizationMode,
    });
    const offer = await this.pc!.createOffer();
    await this.pc!.setLocalDescription(offer);
    await sendCallSignal(this.identity, this.ctx, 'offer', { sdp: offer });
    this.armIceWatch();
  }

  async acceptIncomingCall(signal: CallSignalPayload): Promise<void> {
    if (!this.identity) {
      throw new Error('Identité requise.');
    }

    // Preserve SDP/ICE queued for this callId (offer often races ahead of accept).
    const offer =
      this.earlyOffers.get(signal.callId) ??
      (this.ctx?.callId === signal.callId ? this.pendingOffer : null);
    const ice = [
      ...(this.earlyIce.get(signal.callId) ?? []),
      ...(this.ctx?.callId === signal.callId ? this.pendingRemoteIce : []),
    ];

    if (
      this.ctx?.callId !== signal.callId ||
      this.state === 'failed' ||
      this.state === 'ended' ||
      this.state === 'idle'
    ) {
      this.teardownMediaOnly();
    }

    this.earlyOffers.delete(signal.callId);
    this.earlyIce.delete(signal.callId);
    this.ctx = {
      callId: signal.callId,
      conversationId: signal.conversationId,
      peerFingerprint: signal.fromFingerprint,
    };
    this.role = 'callee';
    this.calleeAccepted = true;
    this.pendingOffer = offer;
    this.pendingRemoteIce = ice;
    this.setState('connecting');
    await this.ensurePeerConnection();
    await this.flushPendingOfferAndIce();
  }

  /** Callee tapped "Répondre" — PC ready, applies queued SDP offer if any. */
  async answerIncomingCall(): Promise<void> {
    if (!this.identity) {
      return;
    }
    if (this.ctx && this.role === 'callee') {
      await this.acceptIncomingCall({
        v: 1,
        type: 'ring',
        callId: this.ctx.callId,
        conversationId: this.ctx.conversationId,
        fromFingerprint: this.ctx.peerFingerprint,
        ts: Date.now(),
      });
      return;
    }
    // Ring not applied yet — accept as soon as onRing runs.
    this.calleeAccepted = true;
  }

  async setAnonymizationMode(mode: AnonymizationMode): Promise<void> {
    if (!ANONYMIZATION_MODES.includes(mode)) {
      return;
    }
    this.anonymizationMode = mode;
    await this.anonymizer?.setMode(mode);
    await this.syncOutboundTrack();
    this.emit();
  }

  setMuted(muted: boolean): void {
    this.anonymizer?.setMuted(muted);
  }

  async rejectCall(): Promise<void> {
    if (this.identity && this.ctx) {
      try {
        await sendCallSignal(this.identity, this.ctx, 'reject');
      } catch {
        /* relay may be gone */
      }
    }
    this.teardown('ended');
  }

  async endCall(): Promise<void> {
    if (this.identity && this.ctx) {
      try {
        await sendCallSignal(this.identity, this.ctx, 'hangup');
      } catch {
        /* relay may be gone */
      }
    }
    this.teardown('ended');
  }

  dispose(): void {
    this.teardown('ended');
    this.unsubSignals?.();
    this.unsubSignals = null;
    this.identity = null;
  }

  private rememberNonce(nonceHex: string): boolean {
    if (this.handledNonces.includes(nonceHex)) {
      return false;
    }
    this.handledNonces.push(nonceHex);
    if (this.handledNonces.length > HANDLED_NONCE_CAP) {
      this.handledNonces.shift();
    }
    return true;
  }

  private async ensurePeerConnection(): Promise<void> {
    if (this.pc) {
      return;
    }
    const config = await buildRtcConfigurationAsync();
    this.pc = createPeerConnection(
      config,
      (candidate: RTCIceCandidateInit | null) => void this.onLocalIceCandidate(candidate),
      (stream: PlatformMediaStream) => {
        this.remoteStream = stream;
        this.everConnected = true;
        this.iceRestartAttempts = 0;
        this.iceRestartInFlight = false;
        this.clearDisconnectGrace();
        this.setState('connected');
        this.clearIceWatch();
        this.emit();
      },
      (state: RTCPeerConnectionState) => {
        this.connectionState = isWebRtcNativeAvailable ? state : 'simulated';
        void this.onPeerConnectionState(state);
      },
      (iceState: RTCIceConnectionState) => {
        void this.onIceConnectionState(iceState);
      },
    );

    const rawStream = await getUserAudioStream();
    if (!rawStream && isWebRtcNativeAvailable) {
      this.error = 'Microphone inaccessible — vérifiez les permissions.';
      this.setState('failed');
    }
    this.anonymizer = await createVoiceAnonymizer(rawStream, this.anonymizationMode);
    const out = this.anonymizer.outputStream;
    if (out && isWebRtcNativeAvailable) {
      const track = out.getAudioTracks()[0];
      if (track) {
        await this.pc.addTrack(track, out);
      }
    } else if (!isWebRtcNativeAvailable) {
      this.connectionState = 'simulated';
    }
  }

  /** After anonymizer reprocess, swap the RTCRtpSender track (no SDP renegotiation). */
  private async syncOutboundTrack(): Promise<void> {
    if (!this.pc || !isWebRtcNativeAvailable) {
      return;
    }
    const out = this.anonymizer?.outputStream;
    const track = out?.getAudioTracks()[0];
    if (!out || !track) {
      return;
    }
    try {
      await this.pc.replaceAudioTrack(track, out);
    } catch {
      /* sender may be gone during teardown */
    }
  }

  private async onPeerConnectionState(state: RTCPeerConnectionState): Promise<void> {
    if (state === 'connected') {
      this.everConnected = true;
      this.iceRestartAttempts = 0;
      this.iceRestartInFlight = false;
      this.clearDisconnectGrace();
      this.error = null;
      this.setState('connected');
      this.clearIceWatch();
      this.emit();
      return;
    }

    if (state === 'disconnected') {
      // Transient — ICE often recovers without user-facing failure.
      if (this.everConnected && this.state === 'connected') {
        this.armDisconnectGrace();
      }
      this.emit();
      return;
    }

    if (state === 'failed') {
      await this.recoverOrFail('connection');
      return;
    }

    this.emit();
  }

  private async onIceConnectionState(iceState: RTCIceConnectionState): Promise<void> {
    if (iceState === 'connected' || iceState === 'completed') {
      this.everConnected = true;
      this.iceRestartAttempts = 0;
      this.iceRestartInFlight = false;
      this.clearDisconnectGrace();
      if (this.state === 'connecting' || this.state === 'ringing') {
        this.setState('connected');
      }
      this.clearIceWatch();
      this.emit();
      return;
    }

    if (iceState === 'disconnected' && this.everConnected && this.state === 'connected') {
      this.armDisconnectGrace();
      this.emit();
      return;
    }

    if (iceState === 'failed') {
      await this.recoverOrFail('ice');
    }
  }

  private armDisconnectGrace(): void {
    if (this.disconnectGraceTimer) {
      return;
    }
    this.disconnectGraceTimer = setTimeout(() => {
      this.disconnectGraceTimer = null;
      if (
        this.state === 'connected' &&
        (this.connectionState === 'disconnected' ||
          this.pc?.iceConnectionState === 'disconnected' ||
          this.pc?.iceConnectionState === 'failed')
      ) {
        void this.recoverOrFail('disconnect-timeout');
      }
    }, 8_000);
  }

  private clearDisconnectGrace(): void {
    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
  }

  /**
   * One ICE restart (encrypted renegotiation offer) before surfacing a FR error.
   * Avoids spuriously killing a call that already reached "En communication".
   */
  private async recoverOrFail(_reason: string): Promise<void> {
    if (this.state === 'ended' || this.state === 'failed' || this.state === 'idle') {
      return;
    }

    // Already recovering — don't treat a second failed event as terminal.
    if (this.iceRestartInFlight) {
      this.emit();
      return;
    }

    if (
      this.everConnected &&
      this.iceRestartAttempts < 1 &&
      this.pc &&
      this.identity &&
      this.ctx &&
      this.role === 'caller'
    ) {
      this.iceRestartAttempts += 1;
      this.iceRestartInFlight = true;
      this.clearDisconnectGrace();
      try {
        const offer = await this.pc.createOffer({ iceRestart: true });
        await this.pc.setLocalDescription(offer);
        await sendCallSignal(this.identity, this.ctx, 'offer', { sdp: offer });
        this.armIceWatch();
        this.emit();
        return;
      } catch {
        this.iceRestartInFlight = false;
      }
    }

    // Callee: wait briefly for caller's restart; otherwise fail honestly.
    if (this.everConnected && this.role === 'callee' && this.iceRestartAttempts < 1) {
      this.iceRestartAttempts += 1;
      this.iceRestartInFlight = true;
      this.clearDisconnectGrace();
      this.armIceWatch();
      setTimeout(() => {
        this.iceRestartInFlight = false;
        if (
          this.state !== 'ended' &&
          this.state !== 'failed' &&
          this.connectionState !== 'connected' &&
          this.pc?.iceConnectionState !== 'connected' &&
          this.pc?.iceConnectionState !== 'completed'
        ) {
          this.error = turnConnectivityHintFr();
          this.setState('failed');
          this.clearIceWatch();
        }
      }, 12_000);
      this.emit();
      return;
    }

    this.error = turnConnectivityHintFr();
    this.setState('failed');
    this.clearIceWatch();
    this.clearDisconnectGrace();
  }

  private async onLocalIceCandidate(candidate: RTCIceCandidateInit | null): Promise<void> {
    if (!this.identity || !this.ctx || !candidate?.candidate) {
      return;
    }
    // When iceTransportPolicy is relay, drop host/srflx (IP masking).
    // Default policy is `all` so same-LAN calls can use host candidates without TURN.
    if (isRelayOnlyIce() && !/\styp relay\b/i.test(candidate.candidate)) {
      return;
    }
    await sendCallSignal(this.identity, this.ctx, 'ice-candidate', { candidate });
  }

  private armIceWatch(): void {
    this.clearIceWatch();
    this.iceWatchTimer = setTimeout(() => {
      if (this.state === 'connecting' || this.state === 'ringing') {
        if (this.connectionState !== 'connected' && !this.everConnected) {
          this.error = turnConnectivityHintFr();
          this.setState('failed');
        }
      }
      // Post-connect recovery window: only fail if still down after restart attempt.
      if (
        this.iceRestartInFlight &&
        this.connectionState !== 'connected' &&
        this.pc?.iceConnectionState !== 'connected' &&
        this.pc?.iceConnectionState !== 'completed'
      ) {
        this.iceRestartInFlight = false;
        this.error = turnConnectivityHintFr();
        this.setState('failed');
      }
    }, 25_000);
  }

  private clearIceWatch(): void {
    if (this.iceWatchTimer) {
      clearTimeout(this.iceWatchTimer);
      this.iceWatchTimer = null;
    }
  }

  private async flushPendingOfferAndIce(): Promise<void> {
    if (!this.pc || !this.identity || !this.ctx) {
      return;
    }

    const early = this.earlyOffers.get(this.ctx.callId);
    if (early && !this.pendingOffer) {
      this.pendingOffer = early;
      this.earlyOffers.delete(this.ctx.callId);
    }

    const earlyIce = this.earlyIce.get(this.ctx.callId);
    if (earlyIce?.length) {
      this.pendingRemoteIce.push(...earlyIce);
      this.earlyIce.delete(this.ctx.callId);
    }

    if (this.role === 'callee' && this.calleeAccepted && this.pendingOffer) {
      const offer = this.pendingOffer;
      this.pendingOffer = null;
      await this.pc.setRemoteDescription(offer);
      this.remoteDescriptionSet = true;
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await sendCallSignal(this.identity, this.ctx, 'answer', { sdp: answer });
      this.armIceWatch();
      await this.flushQueuedIce();
    }
  }

  private async flushQueuedIce(): Promise<void> {
    if (!this.pc || !this.remoteDescriptionSet) {
      return;
    }
    const queued = this.pendingRemoteIce.splice(0, this.pendingRemoteIce.length);
    for (const candidate of queued) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch {
        /* stale candidate */
      }
    }
  }

  private async handleSignal(signal: DecryptedCallSignal): Promise<void> {
    if (!this.identity) {
      return;
    }
    if (!this.rememberNonce(signal.nonceHex)) {
      return;
    }

    if (signal.type === 'ring') {
      await this.onRing(signal);
      return;
    }

    // Early offer/ICE before ring sets ctx (decrypt race).
    if (!this.ctx || signal.callId !== this.ctx.callId) {
      if (signal.type === 'offer' && signal.sdp) {
        this.earlyOffers.set(signal.callId, signal.sdp);
      }
      if (signal.type === 'ice-candidate' && signal.candidate) {
        const list = this.earlyIce.get(signal.callId) ?? [];
        list.push(signal.candidate);
        this.earlyIce.set(signal.callId, list);
      }
      return;
    }

    if (signal.type === 'hangup' || signal.type === 'reject') {
      this.teardown('ended');
      return;
    }

    if (signal.type === 'offer' && signal.sdp) {
      this.pendingOffer = signal.sdp;
      // Initial answer or mid-call ICE-restart renegotiation (callee).
      if (this.role === 'callee' && this.calleeAccepted) {
        await this.ensurePeerConnection();
        await this.flushPendingOfferAndIce();
      }
      return;
    }

    if (signal.type === 'answer' && signal.sdp && this.role === 'caller') {
      await this.ensurePeerConnection();
      await this.pc!.setRemoteDescription(signal.sdp);
      this.remoteDescriptionSet = true;
      this.iceRestartInFlight = false;
      if (!this.everConnected) {
        this.setState('connecting');
      }
      this.armIceWatch();
      await this.flushQueuedIce();
      return;
    }

    if (signal.type === 'ice-candidate' && signal.candidate) {
      if (!this.remoteDescriptionSet) {
        this.pendingRemoteIce.push(signal.candidate);
        return;
      }
      await this.ensurePeerConnection();
      try {
        await this.pc!.addIceCandidate(signal.candidate);
      } catch {
        /* stale */
      }
    }
  }

  private async onRing(signal: DecryptedCallSignal): Promise<void> {
    // Allow a new ring after failed/ended leftover sessions (web→native was blocked).
    if (
      this.state === 'connecting' ||
      this.state === 'connected' ||
      (this.state === 'ringing' && this.ctx && this.ctx.callId !== signal.callId)
    ) {
      return;
    }

    const alreadyAccepted =
      this.calleeAccepted &&
      (!this.ctx || this.ctx.callId === signal.callId);

    if (this.state === 'failed' || this.state === 'ended') {
      this.teardownMediaOnly();
    }

    this.ctx = {
      callId: signal.callId,
      conversationId: signal.conversationId,
      peerFingerprint: signal.fromFingerprint,
    };
    this.role = 'callee';
    this.calleeAccepted = alreadyAccepted;
    this.setState(alreadyAccepted ? 'connecting' : 'ringing');

    // Apply offer that raced ahead of ring.
    const early = this.earlyOffers.get(signal.callId);
    if (early) {
      this.pendingOffer = early;
      this.earlyOffers.delete(signal.callId);
    }
    const earlyIce = this.earlyIce.get(signal.callId);
    if (earlyIce?.length) {
      this.pendingRemoteIce.push(...earlyIce);
      this.earlyIce.delete(signal.callId);
    }

    // If user already tapped Répondre before ring finished applying.
    if (this.calleeAccepted) {
      await this.ensurePeerConnection();
      await this.flushPendingOfferAndIce();
    }
  }

  private setState(state: CallState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  private resetEphemeral(): void {
    for (const buf of this.ephemeralMaterial) {
      wipeBytes(buf);
    }
    this.ephemeralMaterial = [];
    this.error = null;
    this.remoteStream = null;
  }

  /** Close PC/tracks but keep signal subscription / identity. */
  private teardownMediaOnly(): void {
    this.clearIceWatch();
    this.clearDisconnectGrace();
    this.anonymizer?.dispose();
    this.anonymizer = null;
    this.pc?.close();
    this.pc = null;
    this.pendingOffer = null;
    this.pendingRemoteIce = [];
    this.earlyOffers.clear();
    this.earlyIce.clear();
    this.calleeAccepted = false;
    this.remoteDescriptionSet = false;
    this.iceRestartAttempts = 0;
    this.iceRestartInFlight = false;
    this.everConnected = false;
    this.ctx = null;
    this.role = null;
    this.resetEphemeral();
    this.connectionState = 'new';
    this.state = 'idle';
  }

  private teardown(finalState: CallState): void {
    this.teardownMediaOnly();
    this.connectionState = 'closed';
    this.setState(finalState);
  }
}

let singleton: WebRtcCallSession | null = null;

export function getWebRtcCallSession(): WebRtcCallSession {
  if (!singleton) {
    singleton = new WebRtcCallSession();
  }
  return singleton;
}

export type { AnonymizationMode, OutgoingCallContext, DecryptedCallSignal, CallSignalPayload };
