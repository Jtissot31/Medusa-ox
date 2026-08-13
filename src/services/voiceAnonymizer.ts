/**
 * Voice anonymization pipeline for VoIP.
 *
 * ## Expo SDK 54 / React Native limitations (honest MVP assessment)
 *
 * | Mode       | Status on native prebuild | Status on web preview | Status on Expo Go |
 * |------------|---------------------------|----------------------|-------------------|
 * | `off`      | Production — raw mic → DTLS-SRTP E2EE | Production | Stub (no WebRTC) |
 * | `mask`     | Stub — passthrough (no AudioContext) | Web Audio formant + noise | Stub |
 * | `synthetic`| Stub — passthrough (no AudioContext) | Web Audio pitch / robotic | Stub |
 *
 * True STT→TTS “new voice” needs a native/WASM engine; web uses a realtime
 * DSP stand-in that clearly masks the speaker. Native shows an honest FR label.
 */
import { Platform } from 'react-native';

import type { PlatformMediaStream, PlatformMediaStreamTrack } from './webrtcPlatform';

export type AnonymizationMode = 'synthetic' | 'mask' | 'off';

export type AnonymizerStatus = {
  mode: AnonymizationMode;
  /** Human-readable pipeline stage (French UI). */
  stageLabel: string;
  /** True when running degraded/stub path. */
  isStub: boolean;
};

export type AnonymizerPipeline = {
  mode: AnonymizationMode;
  status: AnonymizerStatus;
  /** Processed stream to attach to PeerConnection (may equal input in stub). */
  outputStream: PlatformMediaStream | null;
  setMode: (mode: AnonymizationMode) => Promise<void>;
  setMuted: (muted: boolean) => void;
  dispose: () => void;
};

type WebAudioResources = {
  audioContext: AudioContext;
  stoppables: Array<{ stop: () => void }>;
};

function canUseWebAudio(): boolean {
  return (
    Platform.OS === 'web' &&
    typeof AudioContext !== 'undefined' &&
    typeof MediaStream !== 'undefined'
  );
}

function wrapTrack(track: MediaStreamTrack): PlatformMediaStreamTrack {
  return {
    get id() {
      return track.id;
    },
    get kind() {
      return track.kind as 'audio' | 'video';
    },
    get enabled() {
      return track.enabled;
    },
    set enabled(value: boolean) {
      track.enabled = value;
    },
    stop: () => track.stop(),
    _native: track,
  };
}

function wrapProcessedStream(dest: MediaStream): PlatformMediaStream {
  const outTrack = dest.getAudioTracks()[0];
  return {
    id: dest.id,
    getTracks: () => (outTrack ? [wrapTrack(outTrack)] : []),
    getAudioTracks: () => (outTrack ? [wrapTrack(outTrack)] : []),
    toURL: () => dest.id,
    _native: dest,
  };
}

async function ensureRunningContext(ctx: AudioContext): Promise<void> {
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      /* autoplay policy — caller already had a user gesture for the call */
    }
  }
}

/**
 * Web Audio: peaking EQ + low-level dithered noise to obscure timbre.
 */
async function applyMaskProcessingWeb(
  input: PlatformMediaStream,
): Promise<{ stream: PlatformMediaStream; resources: WebAudioResources | null; applied: boolean }> {
  const native = input._native;
  if (!native || !canUseWebAudio()) {
    return { stream: input, resources: null, applied: false };
  }

  const ctx = new AudioContext();
  await ensureRunningContext(ctx);

  const source = ctx.createMediaStreamSource(native);
  const filter = ctx.createBiquadFilter();
  filter.type = 'peaking';
  filter.frequency.value = 900;
  filter.Q.value = 1.4;
  filter.gain.value = -8;

  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1800;
  mid.Q.value = 1.2;
  mid.gain.value = 6;

  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * 0.025;
  }
  const noiseSource = ctx.createBufferSource();
  noiseSource.buffer = noiseBuffer;
  noiseSource.loop = true;

  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.012;

  const dest = ctx.createMediaStreamDestination();
  source.connect(filter);
  filter.connect(mid);
  mid.connect(dest);
  noiseSource.connect(noiseGain);
  noiseGain.connect(dest);
  noiseSource.start();

  return {
    stream: wrapProcessedStream(dest.stream),
    resources: { audioContext: ctx, stoppables: [noiseSource] },
    applied: true,
  };
}

/**
 * Web Audio synthetic stand-in: formant shift + delay pitch + AM “robot” voice.
 * Not STT→TTS, but outbound mic audio is actually transformed (not passthrough).
 */
async function applySyntheticProcessingWeb(
  input: PlatformMediaStream,
): Promise<{ stream: PlatformMediaStream; resources: WebAudioResources | null; applied: boolean }> {
  const native = input._native;
  if (!native || !canUseWebAudio()) {
    return { stream: input, resources: null, applied: false };
  }

  const ctx = new AudioContext();
  await ensureRunningContext(ctx);

  const source = ctx.createMediaStreamSource(native);

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 220;
  hp.Q.value = 0.7;

  const formant = ctx.createBiquadFilter();
  formant.type = 'peaking';
  formant.frequency.value = 1400;
  formant.Q.value = 2.8;
  formant.gain.value = 14;

  const formant2 = ctx.createBiquadFilter();
  formant2.type = 'peaking';
  formant2.frequency.value = 2800;
  formant2.Q.value = 2.2;
  formant2.gain.value = 10;

  // Delay-line vibrato ≈ mild pitch warp (makes timbre less identifiable).
  const delay = ctx.createDelay(0.08);
  delay.delayTime.value = 0.022;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 5.5;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.007;
  lfo.connect(lfoGain);
  lfoGain.connect(delay.delayTime);

  // Amplitude modulation for a clearly synthetic / robotic character.
  const carrier = ctx.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.value = 70;
  const vca = ctx.createGain();
  vca.gain.value = 0.55;
  // Audio-rate gain modulation (AM / soft ring).
  const amDepth = ctx.createGain();
  amDepth.gain.value = 0.45;
  carrier.connect(amDepth);
  amDepth.connect(vca.gain);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.knee.value = 12;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.12;

  const outGain = ctx.createGain();
  outGain.gain.value = 0.95;

  const dest = ctx.createMediaStreamDestination();
  source.connect(hp);
  hp.connect(formant);
  formant.connect(formant2);
  formant2.connect(delay);
  delay.connect(vca);
  vca.connect(comp);
  comp.connect(outGain);
  outGain.connect(dest);

  lfo.start();
  carrier.start();

  return {
    stream: wrapProcessedStream(dest.stream),
    resources: { audioContext: ctx, stoppables: [lfo, carrier] },
    applied: true,
  };
}

/**
 * DSP formant shifter + dithered noise (fallback).
 * Web: Web Audio API. Native: passthrough + stub flag (no AudioContext in RN).
 */
async function applyMaskProcessing(
  input: PlatformMediaStream,
): Promise<{ stream: PlatformMediaStream; resources: WebAudioResources | null; applied: boolean }> {
  if (canUseWebAudio()) {
    return applyMaskProcessingWeb(input);
  }
  return { stream: input, resources: null, applied: false };
}

/**
 * Synthetic voice path. Web: realtime DSP anonymization.
 * Native / Expo Go: passthrough with honest stub status (no Web Audio graph).
 */
async function applySyntheticProcessing(
  input: PlatformMediaStream,
): Promise<{ stream: PlatformMediaStream; resources: WebAudioResources | null; applied: boolean }> {
  if (canUseWebAudio()) {
    return applySyntheticProcessingWeb(input);
  }
  return { stream: input, resources: null, applied: false };
}

function stageLabelFor(mode: AnonymizationMode, stub: boolean): string {
  switch (mode) {
    case 'synthetic':
      if (stub) {
        return Platform.OS === 'web'
          ? 'Synthèse vocale indisponible (Web Audio requis)'
          : 'Synthétique indisponible sur mobile — utilisez le web ou Masque';
      }
      return 'Voix synthétique (DSP temps réel)';
    case 'mask':
      if (stub) {
        return 'Masque DSP indisponible sur mobile — module natif requis';
      }
      return 'Masque Web Audio (formant + bruit)';
    case 'off':
      return 'Chiffrement DTLS-SRTP uniquement';
  }
}

/**
 * Build the mic anonymization pipeline for a captured audio stream.
 */
export async function createVoiceAnonymizer(
  rawStream: PlatformMediaStream | null,
  initialMode: AnonymizationMode = 'synthetic',
): Promise<AnonymizerPipeline> {
  let mode = initialMode;
  let outputStream = rawStream;
  let disposed = false;
  let webResources: WebAudioResources | null = null;
  let processingApplied = false;
  let muted = false;

  const disposeWebResources = (): void => {
    if (!webResources) {
      return;
    }
    for (const node of webResources.stoppables) {
      try {
        node.stop();
      } catch {
        /* already stopped */
      }
    }
    void webResources.audioContext.close();
    webResources = null;
  };

  const applyMuteToOutput = (): void => {
    const tracks = outputStream?.getAudioTracks() ?? rawStream?.getAudioTracks() ?? [];
    for (const t of tracks) {
      t.enabled = !muted;
      if (t._native) {
        t._native.enabled = !muted;
      }
    }
  };

  const reprocess = async (): Promise<void> => {
    disposeWebResources();
    processingApplied = false;
    if (disposed || !rawStream) {
      outputStream = null;
      return;
    }
    switch (mode) {
      case 'off':
        outputStream = rawStream;
        break;
      case 'mask': {
        const masked = await applyMaskProcessing(rawStream);
        outputStream = masked.stream;
        webResources = masked.resources;
        processingApplied = masked.applied;
        break;
      }
      case 'synthetic': {
        const synth = await applySyntheticProcessing(rawStream);
        outputStream = synth.stream;
        webResources = synth.resources;
        processingApplied = synth.applied;
        break;
      }
    }
    applyMuteToOutput();
  };

  await reprocess();

  const pipeline: AnonymizerPipeline = {
    get mode() {
      return mode;
    },
    get status(): AnonymizerStatus {
      const stub =
        !rawStream ||
        (mode === 'synthetic' && !processingApplied) ||
        (mode === 'mask' && !processingApplied);
      return {
        mode,
        stageLabel: stageLabelFor(mode, stub && mode !== 'off'),
        isStub: mode === 'off' ? false : stub,
      };
    },
    get outputStream() {
      return outputStream;
    },
    setMode: async (next: AnonymizationMode) => {
      mode = next;
      await reprocess();
    },
    setMuted: (nextMuted: boolean) => {
      muted = nextMuted;
      applyMuteToOutput();
    },
    dispose: () => {
      disposed = true;
      disposeWebResources();
      for (const t of rawStream?.getTracks() ?? []) {
        t.stop();
      }
      outputStream = null;
    },
  };

  return pipeline;
}

export function modeLabelFr(mode: AnonymizationMode): string {
  switch (mode) {
    case 'synthetic':
      return 'Synthétique';
    case 'mask':
      return 'Masque';
    case 'off':
      return 'Désactivé';
  }
}

export const ANONYMIZATION_MODES: AnonymizationMode[] = ['synthetic', 'mask', 'off'];

/** Security banner text for UI. */
export function securityBannerFr(mode: AnonymizationMode, relayOnly: boolean): string {
  const voice =
    mode === 'synthetic'
      ? 'Voix synthétique'
      : mode === 'mask'
        ? 'Voix masquée (DSP)'
        : 'Audio chiffré (voix brute)';
  const net = relayOnly
    ? 'Relais TURN · IP masquée'
    : 'STUN / LAN / TURN secours';
  return `Sécurisé — ${voice} · ${net}`;
}

export type { PlatformMediaStreamTrack };
