/**
 * DM session-key epoch rotation (not long-term identity).
 *
 * Why not rotate the Ed25519/X25519 identity seed?
 * Fingerprints, QR invites, and friend graphs are bound to that identity.
 * Rotating it would break verification and look like a new account.
 *
 * Instead we version a **session epoch** layered on the shared ECDH DM root:
 * - Outbound seals with the current epoch key (HKDF(root, epoch)).
 * - Inbound tries envelope.keyEpoch, then current + previous epochs, then 0.
 * - Contacts, conversations, and already-decrypted local history are untouched.
 * - Previous epochs stay in `previousEpochs` so late/old ciphertext still opens.
 */
import {
  deviceBoundOptions,
  getSecretQuiet,
  setSecret,
  STORE_KEYS,
} from '../../storage/secureStore';

export type KeyRotationInterval = 'off' | '7d' | '30d' | '90d';

export type SessionKeyRotationState = {
  /** Current outbound session epoch (0 = legacy shared DM root). */
  epoch: number;
  /** When the current epoch became active (ms). */
  keyCreatedAt: number;
  interval: KeyRotationInterval;
  /** Historical epochs kept for decryption (newest first, capped). */
  previousEpochs: number[];
  lastRotationCheckAt: number;
};

const MAX_PREVIOUS_EPOCHS = 64;

const INTERVAL_MS: Record<Exclude<KeyRotationInterval, 'off'>, number> = {
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '90d': 90 * 24 * 60 * 60 * 1000,
};

export const KEY_ROTATION_INTERVAL_OPTIONS: {
  value: KeyRotationInterval;
  label: string;
}[] = [
  { value: 'off', label: 'Désactivé' },
  { value: '7d', label: 'Tous les 7 jours' },
  { value: '30d', label: 'Tous les 30 jours' },
  { value: '90d', label: 'Tous les 90 jours' },
];

let cache: SessionKeyRotationState | null = null;
const listeners = new Set<(state: SessionKeyRotationState) => void>();

function notify(state: SessionKeyRotationState): void {
  for (const listener of listeners) {
    listener(state);
  }
}

function defaultState(now = Date.now()): SessionKeyRotationState {
  return {
    epoch: 0,
    keyCreatedAt: now,
    interval: 'off',
    previousEpochs: [],
    lastRotationCheckAt: now,
  };
}

function sanitize(raw: Partial<SessionKeyRotationState> | null): SessionKeyRotationState {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const epoch =
    typeof raw.epoch === 'number' && Number.isFinite(raw.epoch) && raw.epoch >= 0
      ? Math.floor(raw.epoch)
      : 0;
  const keyCreatedAt =
    typeof raw.keyCreatedAt === 'number' && raw.keyCreatedAt > 0
      ? raw.keyCreatedAt
      : Date.now();
  const interval: KeyRotationInterval =
    raw.interval === '7d' ||
    raw.interval === '30d' ||
    raw.interval === '90d' ||
    raw.interval === 'off'
      ? raw.interval
      : 'off';
  const previousEpochs = Array.isArray(raw.previousEpochs)
    ? raw.previousEpochs
        .filter((n): n is number => typeof n === 'number' && n >= 0)
        .map((n) => Math.floor(n))
        .slice(0, MAX_PREVIOUS_EPOCHS)
    : [];
  const lastRotationCheckAt =
    typeof raw.lastRotationCheckAt === 'number' && raw.lastRotationCheckAt > 0
      ? raw.lastRotationCheckAt
      : keyCreatedAt;
  return {
    epoch,
    keyCreatedAt,
    interval,
    previousEpochs,
    lastRotationCheckAt,
  };
}

async function persist(state: SessionKeyRotationState): Promise<void> {
  cache = state;
  await setSecret(
    STORE_KEYS.SESSION_KEY_ROTATION,
    JSON.stringify(state),
    deviceBoundOptions(),
  );
  notify(state);
}

/** Load (or initialize) rotation state. Persists keyCreatedAt on first run. */
export async function getSessionKeyRotationState(): Promise<SessionKeyRotationState> {
  if (cache) {
    return cache;
  }
  const raw = await getSecretQuiet(
    STORE_KEYS.SESSION_KEY_ROTATION,
    deviceBoundOptions(),
  );
  if (!raw) {
    const created = defaultState();
    await persist(created);
    return created;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SessionKeyRotationState>;
    const state = sanitize(parsed);
    // Heal missing/corrupt timestamp without wiping epochs.
    if (
      typeof parsed.keyCreatedAt !== 'number' ||
      parsed.keyCreatedAt <= 0
    ) {
      await persist(state);
    } else {
      cache = state;
    }
    return state;
  } catch {
    const created = defaultState();
    await persist(created);
    return created;
  }
}

export function subscribeSessionKeyRotation(
  listener: (state: SessionKeyRotationState) => void,
): () => void {
  listeners.add(listener);
  void getSessionKeyRotationState().then(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function setKeyRotationInterval(
  interval: KeyRotationInterval,
): Promise<SessionKeyRotationState> {
  const current = await getSessionKeyRotationState();
  const next: SessionKeyRotationState = {
    ...current,
    interval,
    lastRotationCheckAt: Date.now(),
  };
  await persist(next);
  return maybeRotateSessionKeys();
}

/**
 * Epochs to try when decrypting inbound DM ciphertext (deduped, current first).
 * Always includes 0 (legacy root) so pre-rotation history stays readable.
 */
export function decryptionEpochCandidates(
  state: SessionKeyRotationState,
  hintedEpoch?: number,
): number[] {
  const out: number[] = [];
  const push = (n: number) => {
    const e = Math.floor(n);
    if (e < 0 || out.includes(e)) {
      return;
    }
    out.push(e);
  };
  if (typeof hintedEpoch === 'number' && Number.isFinite(hintedEpoch)) {
    push(hintedEpoch);
  }
  push(state.epoch);
  for (const prev of state.previousEpochs) {
    push(prev);
  }
  push(0);
  return out;
}

/**
 * Advance the session epoch. Archives the previous epoch for decrypt.
 * Does not touch identity keys, contacts, conversations, or message rows.
 */
export async function rotateSessionKeysNow(): Promise<SessionKeyRotationState> {
  const current = await getSessionKeyRotationState();
  const previousEpochs = [
    current.epoch,
    ...current.previousEpochs.filter((e) => e !== current.epoch),
  ].slice(0, MAX_PREVIOUS_EPOCHS);
  const next: SessionKeyRotationState = {
    ...current,
    epoch: current.epoch + 1,
    keyCreatedAt: Date.now(),
    previousEpochs,
    lastRotationCheckAt: Date.now(),
  };
  await persist(next);
  return next;
}

export function isRotationDue(
  state: SessionKeyRotationState,
  now = Date.now(),
): boolean {
  if (state.interval === 'off') {
    return false;
  }
  const windowMs = INTERVAL_MS[state.interval];
  return now - state.keyCreatedAt >= windowMs;
}

/**
 * If auto-rotation is enabled and the interval elapsed, bump the epoch.
 * Safe to call often (hub mount / profile open).
 */
export async function maybeRotateSessionKeys(): Promise<SessionKeyRotationState> {
  const state = await getSessionKeyRotationState();
  if (!isRotationDue(state)) {
    if (Date.now() - state.lastRotationCheckAt > 60_000) {
      const touched = { ...state, lastRotationCheckAt: Date.now() };
      await persist(touched);
      return touched;
    }
    return state;
  }
  return rotateSessionKeysNow();
}

/** French human-readable age of the current session key epoch. */
export function formatKeyAgeFr(
  keyCreatedAt: number,
  now = Date.now(),
): string {
  const ms = Math.max(0, now - keyCreatedAt);
  const sec = Math.floor(ms / 1000);
  if (sec < 60) {
    return 'moins d’une minute';
  }
  const min = Math.floor(sec / 60);
  if (min < 60) {
    return min <= 1 ? '1 minute' : `${min} minutes`;
  }
  const hours = Math.floor(min / 60);
  if (hours < 48) {
    return hours <= 1 ? '1 heure' : `${hours} heures`;
  }
  const days = Math.floor(hours / 24);
  if (days < 60) {
    return days <= 1 ? '1 jour' : `${days} jours`;
  }
  const months = Math.floor(days / 30);
  if (months < 24) {
    return months <= 1 ? '1 mois' : `${months} mois`;
  }
  const years = Math.floor(days / 365);
  return years <= 1 ? '1 an' : `${years} ans`;
}

export function rotationIntervalLabelFr(interval: KeyRotationInterval): string {
  return (
    KEY_ROTATION_INTERVAL_OPTIONS.find((o) => o.value === interval)?.label ??
    'Désactivé'
  );
}
