/**
 * Global incoming-call state — popup overlay above any hub screen.
 */
import {
  getConversationRepository,
  resolveConversationTitle,
} from '../conversations';
import { fingerprintsEqual } from '../crypto/fingerprint';
import type { IdentityKeypair } from '../crypto';

import {
  subscribeCallSignals,
  type DecryptedCallSignal,
} from './callSignaling';
import { getWebRtcCallSession } from './webrtcService';

export type PendingIncomingCall = {
  callId: string;
  fromFingerprint: string;
  peerFingerprint: string;
  conversationId: string;
  displayName: string;
};

export type OpenIncomingCallParams = {
  conversationId: string;
  peerFingerprint: string;
  peerLabel: string;
  acceptedFromPopup: boolean;
};

type IncomingCallListener = (call: PendingIncomingCall | null) => void;

type NavigationHandler = (params: OpenIncomingCallParams) => void;

let pendingCall: PendingIncomingCall | null = null;
const listeners = new Set<IncomingCallListener>();
let navigationHandler: NavigationHandler | null = null;
let attachedIdentity: IdentityKeypair | null = null;

function emit(): void {
  for (const listener of listeners) {
    listener(pendingCall);
  }
}

export function getPendingIncomingCall(): PendingIncomingCall | null {
  return pendingCall;
}

export function subscribePendingIncomingCall(
  listener: IncomingCallListener,
): () => void {
  listeners.add(listener);
  listener(pendingCall);
  return () => listeners.delete(listener);
}

export function registerIncomingCallNavigation(
  handler: NavigationHandler,
): () => void {
  navigationHandler = handler;
  return () => {
    if (navigationHandler === handler) {
      navigationHandler = null;
    }
  };
}

export function clearPendingIncomingCall(): void {
  if (!pendingCall) {
    return;
  }
  pendingCall = null;
  emit();
}

async function resolveDisplayName(
  signal: DecryptedCallSignal,
  identity: IdentityKeypair,
): Promise<PendingIncomingCall> {
  let peerFingerprint = signal.fromFingerprint;
  let displayName = 'Contact mystère';

  const repo = getConversationRepository();
  const conv = await repo.getConversation(signal.conversationId);
  if (conv) {
    displayName = resolveConversationTitle(conv, identity.fingerprint);
    const peer = conv.members.find(
      (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
    );
    if (peer) {
      peerFingerprint = peer.fingerprint;
    }
  }

  return {
    callId: signal.callId,
    fromFingerprint: signal.fromFingerprint,
    peerFingerprint,
    conversationId: signal.conversationId,
    displayName: displayName.trim() || 'Contact mystère',
  };
}

async function presentRing(
  signal: DecryptedCallSignal,
  identity: IdentityKeypair,
): Promise<void> {
  if (fingerprintsEqual(signal.fromFingerprint, identity.fingerprint)) {
    return;
  }

  const { getFriendStatus } = await import('../friends/store');
  if ((await getFriendStatus(signal.fromFingerprint)) !== 'friends') {
    // Drop rings from non-accepted peers (mandatory contact handshake).
    return;
  }

  const session = getWebRtcCallSession();
  const snap = session.snapshot();
  // Drop only when another live call is in progress (not leftover failed/ended).
  if (
    (snap.state === 'connecting' || snap.state === 'connected') &&
    snap.callId !== signal.callId
  ) {
    return;
  }
  if (
    snap.state === 'ringing' &&
    snap.callId != null &&
    snap.callId !== signal.callId
  ) {
    return;
  }

  if (pendingCall?.callId === signal.callId) {
    return;
  }

  pendingCall = await resolveDisplayName(signal, identity);
  emit();
}

function shouldClearOnSignal(signal: DecryptedCallSignal): boolean {
  if (!pendingCall) {
    return false;
  }
  if (signal.callId !== pendingCall.callId) {
    return false;
  }
  return (
    signal.type === 'hangup' ||
    signal.type === 'reject' ||
    (signal.type === 'ring' &&
      fingerprintsEqual(signal.fromFingerprint, attachedIdentity?.fingerprint ?? ''))
  );
}

/** Wire ring / cancel signals for the global incoming-call popup. */
export function startIncomingCallListener(
  identity: IdentityKeypair,
): () => void {
  attachedIdentity = identity;
  getWebRtcCallSession().attachIdentity(identity);

  return subscribeCallSignals(async (signal) => {
    if (signal.type === 'ring') {
      await presentRing(signal, identity);
      return;
    }
    if (shouldClearOnSignal(signal)) {
      clearPendingIncomingCall();
    }
  });
}

export function stopIncomingCallListener(): void {
  attachedIdentity = null;
  clearPendingIncomingCall();
}

export async function acceptPendingIncomingCall(): Promise<void> {
  const call = pendingCall;
  if (!call) {
    return;
  }

  clearPendingIncomingCall();

  const session = getWebRtcCallSession();
  await session.acceptIncomingCall({
    v: 1,
    type: 'ring',
    callId: call.callId,
    conversationId: call.conversationId,
    fromFingerprint: call.fromFingerprint,
    ts: Date.now(),
  });

  navigationHandler?.({
    conversationId: call.conversationId,
    peerFingerprint: call.peerFingerprint,
    peerLabel: call.displayName,
    acceptedFromPopup: true,
  });
}

export async function declinePendingIncomingCall(): Promise<void> {
  const call = pendingCall;
  if (!call) {
    return;
  }

  clearPendingIncomingCall();
  await getWebRtcCallSession().rejectCall();
}
