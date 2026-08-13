/**
 * Duress / decoy / primary PIN vault.
 *
 * - PIN → KEK via PBKDF2-SHA256; wrap keys sealed with AES-256-GCM.
 * - Three identical SecureStore slots (a/b/c); unlock tries all (constant-time-ish).
 * - Duress slot carries no DB key — match triggers full purge.
 *
 * Native: SecureStore + SQLCipher. Web: degraded (localStorage / no wipe guarantee).
 */
import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';
import { BackHandler, Platform } from 'react-native';

import {
  bytesToHex,
  hexToBytes,
  utf8,
  wipeBytes,
} from '../../crypto/bytes';
import {
  clearIdentitySessionCache,
  wipeStoredIdentity,
} from '../../crypto/identityStore';
import { clearSessionLock } from '../../keyboard/sessionLock';
import { stopEphemeralJanitor } from '../../messages/ephemeral';
import { memoryMessageStore } from '../../messages/memory';
import { clearActiveCircuit, getRelayClient } from '../../network';
import { lockVaultSession } from '../../storage/biometricLock';
import { memoryConversationStore } from '../../storage/conversationMemory';
import { getOrCreateDbWrapKey, wipeDbWrapKey } from '../../storage/dbKey';
import {
  deleteSecretQuiet,
  getSecretQuiet,
  isSecureStoreSupported,
  setSecret,
  STORE_KEYS,
} from '../../storage/secureStore';
import { clearMediaVaultKeyCache } from '../../vault/mediaCrypto';
import { memoryMediaStore } from '../../vault/mediaMemory';
import { clearMediaVaultPreviewCache } from '../../vault/mediaVault';
import {
  closeActiveVaultDatabase,
  destroyAllVaultDatabases,
  resetVaultProfile,
} from '../database/dbManager';

/** SecureStore keys — slot labels are opaque (not primary/decoy/duress). */
const SLOT_KEYS = [
  'ox.vault.slot.a.v1',
  'ox.vault.slot.b.v1',
  'ox.vault.slot.c.v1',
] as const;

const OPTS_KEY = 'ox.vault.security.opts.v1';
const FRIENDS_KEY = 'ox.friends.v1';
const BLOCKLIST_KEY = 'ox.moderation.blocklist.v1';
const PREFS_KEY = 'ox.settings.prefs.v1';

const PBKDF2_ITERATIONS = 120_000;
const SALT_LEN = 16;
const NONCE_LEN = 12;
const WRAP_KEY_LEN = 32;
const PIN_MIN = 4;
const PIN_MAX = 12;

export type VaultUnlockMode = 'primary' | 'decoy' | 'duress';

export type VaultUnlockSuccess =
  | {
      ok: true;
      mode: 'primary' | 'decoy';
      wrapKeyHex: string;
      /** Decoy-only ephemeral identity seed (hex). */
      identitySeedHex?: string;
    }
  | { ok: true; mode: 'duress' }
  | { ok: false; error: string };

export type SecurityVaultOptions = {
  /** Shake-to-wipe while lock screen is active (native). */
  shakeToWipe: boolean;
  /** After duress purge, call BackHandler.exitApp() when possible. */
  exitAfterPurge: boolean;
};

export type PinConfigStatus = {
  primary: boolean;
  decoy: boolean;
  duress: boolean;
  /** True when at least one real PIN slot is configured. */
  pinGateEnabled: boolean;
  options: SecurityVaultOptions;
  /** False on web — PIN vault is preview-only / not hardware-backed. */
  nativeReady: boolean;
};

type SlotKind = 'p' | 'd' | 'u' | 'j';

type SlotPayload = {
  t: SlotKind;
  /** SQLCipher wrap key (primary / decoy). */
  k?: string;
  /** Decoy identity seed hex. */
  id?: string;
};

type SlotRecord = {
  v: 1;
  saltHex: string;
  nonceHex: string;
  ctHex: string;
};

type StoredOpts = SecurityVaultOptions & {
  primary: boolean;
  decoy: boolean;
  duress: boolean;
  primarySlot: number;
  decoySlot: number;
  duressSlot: number;
};

const DEFAULT_OPTS: StoredOpts = {
  shakeToWipe: false,
  exitAfterPurge: true,
  primary: false,
  decoy: false,
  duress: false,
  primarySlot: 0,
  decoySlot: 1,
  duressSlot: 2,
};

let cachedOpts: SecurityVaultOptions | null = null;

function assertPinFormat(pin: string): void {
  if (!/^\d+$/.test(pin) || pin.length < PIN_MIN || pin.length > PIN_MAX) {
    throw new Error(`Le code doit contenir ${PIN_MIN} à ${PIN_MAX} chiffres.`);
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const aa = a.toLowerCase();
  const bb = b.toLowerCase();
  const len = Math.max(aa.length, bb.length);
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (aa.charCodeAt(i) || 0) ^ (bb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

async function deriveKek(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  return pbkdf2Async(sha256, utf8(pin), salt, {
    c: PBKDF2_ITERATIONS,
    dkLen: WRAP_KEY_LEN,
  });
}

async function randomHex(bytes: number): Promise<string> {
  return bytesToHex(await Crypto.getRandomBytesAsync(bytes));
}

function encodeSlot(record: SlotRecord): string {
  return JSON.stringify(record);
}

function parseSlot(raw: string | null): SlotRecord | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SlotRecord>;
    if (
      parsed.v !== 1 ||
      typeof parsed.saltHex !== 'string' ||
      typeof parsed.nonceHex !== 'string' ||
      typeof parsed.ctHex !== 'string'
    ) {
      return null;
    }
    return {
      v: 1,
      saltHex: parsed.saltHex,
      nonceHex: parsed.nonceHex,
      ctHex: parsed.ctHex,
    };
  } catch {
    return null;
  }
}

async function sealPayload(
  pin: string,
  payload: SlotPayload,
): Promise<SlotRecord> {
  const salt = await Crypto.getRandomBytesAsync(SALT_LEN);
  const nonce = await Crypto.getRandomBytesAsync(NONCE_LEN);
  const kek = await deriveKek(pin, salt);
  try {
    const aes = gcm(kek, nonce);
    const ct = aes.encrypt(utf8(JSON.stringify(payload)));
    return {
      v: 1,
      saltHex: bytesToHex(salt),
      nonceHex: bytesToHex(nonce),
      ctHex: bytesToHex(ct),
    };
  } finally {
    wipeBytes(kek);
    wipeBytes(salt);
    wipeBytes(nonce);
  }
}

async function tryOpenSlot(
  pin: string,
  record: SlotRecord,
): Promise<SlotPayload | null> {
  let salt: Uint8Array | null = null;
  let nonce: Uint8Array | null = null;
  let kek: Uint8Array | null = null;
  try {
    salt = hexToBytes(record.saltHex);
    nonce = hexToBytes(record.nonceHex);
    const ct = hexToBytes(record.ctHex);
    kek = await deriveKek(pin, salt);
    const aes = gcm(kek, nonce);
    const pt = aes.decrypt(ct);
    const text = new TextDecoder().decode(pt);
    wipeBytes(pt);
    const parsed = JSON.parse(text) as SlotPayload;
    if (parsed.t !== 'p' && parsed.t !== 'd' && parsed.t !== 'u') {
      return null;
    }
    if ((parsed.t === 'p' || parsed.t === 'd') && typeof parsed.k !== 'string') {
      return null;
    }
    if (parsed.k && !/^[0-9a-f]{64}$/i.test(parsed.k)) {
      return null;
    }
    if (parsed.id && !/^[0-9a-f]{64}$/i.test(parsed.id)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  } finally {
    if (salt) wipeBytes(salt);
    if (nonce) wipeBytes(nonce);
    if (kek) wipeBytes(kek);
  }
}

/** Dummy ciphertext of realistic length so empty slots look occupied. */
async function sealJunk(): Promise<SlotRecord> {
  const junkPin = await randomHex(8);
  return sealPayload(junkPin, { t: 'j' });
}

async function readAllSlots(): Promise<(SlotRecord | null)[]> {
  return Promise.all(SLOT_KEYS.map((key) => getSecretQuiet(key).then(parseSlot)));
}

async function writeSlot(index: number, record: SlotRecord): Promise<void> {
  const key = SLOT_KEYS[index];
  if (!key) {
    throw new Error('Emplacement coffre invalide.');
  }
  await setSecret(key, encodeSlot(record));
}

function parseOpts(raw: string | null): StoredOpts {
  if (!raw) {
    return { ...DEFAULT_OPTS };
  }
  try {
    const p = JSON.parse(raw) as Partial<StoredOpts>;
    return {
      shakeToWipe: Boolean(p.shakeToWipe),
      exitAfterPurge:
        typeof p.exitAfterPurge === 'boolean'
          ? p.exitAfterPurge
          : DEFAULT_OPTS.exitAfterPurge,
      primary: Boolean(p.primary),
      decoy: Boolean(p.decoy),
      duress: Boolean(p.duress),
      primarySlot:
        typeof p.primarySlot === 'number' ? p.primarySlot : DEFAULT_OPTS.primarySlot,
      decoySlot:
        typeof p.decoySlot === 'number' ? p.decoySlot : DEFAULT_OPTS.decoySlot,
      duressSlot:
        typeof p.duressSlot === 'number' ? p.duressSlot : DEFAULT_OPTS.duressSlot,
    };
  } catch {
    return { ...DEFAULT_OPTS };
  }
}

async function loadStoredOpts(): Promise<StoredOpts> {
  const opts = parseOpts(await getSecretQuiet(OPTS_KEY));
  cachedOpts = {
    shakeToWipe: opts.shakeToWipe,
    exitAfterPurge: opts.exitAfterPurge,
  };
  return opts;
}

async function persistOpts(next: StoredOpts): Promise<void> {
  cachedOpts = {
    shakeToWipe: next.shakeToWipe,
    exitAfterPurge: next.exitAfterPurge,
  };
  try {
    await setSecret(OPTS_KEY, JSON.stringify(next));
  } catch {
    // Keep memory cache on web / SecureStore failure.
  }
}

export async function getSecurityVaultOptions(): Promise<SecurityVaultOptions> {
  const opts = await loadStoredOpts();
  return {
    shakeToWipe: opts.shakeToWipe,
    exitAfterPurge: opts.exitAfterPurge,
  };
}

export async function updateSecurityVaultOptions(
  patch: Partial<SecurityVaultOptions>,
): Promise<SecurityVaultOptions> {
  const cur = await loadStoredOpts();
  const next: StoredOpts = {
    ...cur,
    ...patch,
  };
  await persistOpts(next);
  return { shakeToWipe: next.shakeToWipe, exitAfterPurge: next.exitAfterPurge };
}

export async function getPinConfigStatus(): Promise<PinConfigStatus> {
  const opts = await loadStoredOpts();
  return {
    primary: opts.primary,
    decoy: opts.decoy,
    duress: opts.duress,
    pinGateEnabled: opts.primary || opts.decoy || opts.duress,
    options: {
      shakeToWipe: opts.shakeToWipe,
      exitAfterPurge: opts.exitAfterPurge,
    },
    nativeReady: isSecureStoreSupported() && Platform.OS !== 'web',
  };
}

export async function isVaultPinConfigured(): Promise<boolean> {
  const status = await getPinConfigStatus();
  return status.pinGateEnabled;
}

async function ensureSlotSkeleton(): Promise<void> {
  const slots = await readAllSlots();
  for (let i = 0; i < SLOT_KEYS.length; i += 1) {
    if (!slots[i]) {
      try {
        await writeSlot(i, await sealJunk());
      } catch {
        // Web / unavailable — leave empty.
      }
    }
  }
}

async function assertPinNotColliding(
  pin: string,
  except?: SlotKind,
): Promise<void> {
  const slots = await readAllSlots();
  for (const rec of slots) {
    if (!rec) continue;
    const opened = await tryOpenSlot(pin, rec);
    if (!opened) continue;
    if (except && opened.t === except) continue;
    throw new Error('Ce code est déjà utilisé. Choisissez-en un autre.');
  }
}

export async function setPrimaryPin(pin: string): Promise<void> {
  assertPinFormat(pin);
  await assertPinNotColliding(pin, 'p');
  const wrapKeyHex = await getOrCreateDbWrapKey();
  await ensureSlotSkeleton();
  const opts = await loadStoredOpts();
  const target = opts.primarySlot;
  const record = await sealPayload(pin, { t: 'p', k: wrapKeyHex });
  await writeSlot(target, record);
  await persistOpts({ ...opts, primary: true });
}

export async function setDecoyPin(pin: string): Promise<void> {
  assertPinFormat(pin);
  await assertPinNotColliding(pin, 'd');
  const wrapBytes = await Crypto.getRandomBytesAsync(WRAP_KEY_LEN);
  const wrapKeyHex = bytesToHex(wrapBytes);
  wipeBytes(wrapBytes);
  const idBytes = await Crypto.getRandomBytesAsync(WRAP_KEY_LEN);
  const identitySeedHex = bytesToHex(idBytes);
  wipeBytes(idBytes);
  await ensureSlotSkeleton();
  const opts = await loadStoredOpts();
  const target = opts.decoySlot;
  const record = await sealPayload(pin, {
    t: 'd',
    k: wrapKeyHex,
    id: identitySeedHex,
  });
  await writeSlot(target, record);
  await persistOpts({ ...opts, decoy: true });
}

export async function setDuressPin(pin: string): Promise<void> {
  assertPinFormat(pin);
  await assertPinNotColliding(pin, 'u');
  await ensureSlotSkeleton();
  const opts = await loadStoredOpts();
  const target = opts.duressSlot;
  const record = await sealPayload(pin, { t: 'u' });
  await writeSlot(target, record);
  await persistOpts({ ...opts, duress: true });
}

export async function clearDecoyPin(confirmPin: string): Promise<void> {
  assertPinFormat(confirmPin);
  const slots = await readAllSlots();
  for (let i = 0; i < slots.length; i += 1) {
    const rec = slots[i];
    if (!rec) continue;
    const opened = await tryOpenSlot(confirmPin, rec);
    if (opened?.t === 'd') {
      await writeSlot(i, await sealJunk());
      const opts = await loadStoredOpts();
      await persistOpts({ ...opts, decoy: false });
      return;
    }
  }
  throw new Error('Code incorrect.');
}

export async function clearDuressPin(confirmPin: string): Promise<void> {
  assertPinFormat(confirmPin);
  const slots = await readAllSlots();
  for (let i = 0; i < slots.length; i += 1) {
    const rec = slots[i];
    if (!rec) continue;
    const opened = await tryOpenSlot(confirmPin, rec);
    if (opened?.t === 'u') {
      await writeSlot(i, await sealJunk());
      const opts = await loadStoredOpts();
      await persistOpts({ ...opts, duress: false });
      return;
    }
  }
  throw new Error('Code incorrect.');
}

/**
 * Unlock with PIN. Always evaluates every slot before returning (no early exit).
 * Error copy is identical for wrong PIN / missing config.
 */
export async function unlockWithPin(pin: string): Promise<VaultUnlockSuccess> {
  if (!/^\d+$/.test(pin) || pin.length < PIN_MIN || pin.length > PIN_MAX) {
    return { ok: false, error: 'Code incorrect.' };
  }

  const slots = await readAllSlots();
  const hits: SlotPayload[] = [];

  for (const rec of slots) {
    if (!rec) {
      const salt = await Crypto.getRandomBytesAsync(SALT_LEN);
      const kek = await deriveKek(pin, salt);
      wipeBytes(kek);
      wipeBytes(salt);
      continue;
    }
    const opened = await tryOpenSlot(pin, rec);
    if (opened) {
      hits.push(opened);
    }
  }

  if (hits.length === 0) {
    return { ok: false, error: 'Code incorrect.' };
  }

  const duress = hits.find((h) => h.t === 'u');
  if (duress) {
    return { ok: true, mode: 'duress' };
  }
  const decoy = hits.find((h) => h.t === 'd');
  if (decoy?.k) {
    return {
      ok: true,
      mode: 'decoy',
      wrapKeyHex: decoy.k,
      identitySeedHex: decoy.id,
    };
  }
  const primary = hits.find((h) => h.t === 'p');
  if (primary?.k) {
    try {
      const existing = await getSecretQuiet(STORE_KEYS.DB_WRAP_KEY);
      if (!existing || !timingSafeEqualHex(existing, primary.k)) {
        await setSecret(STORE_KEYS.DB_WRAP_KEY, primary.k.toLowerCase());
      }
    } catch {
      // Non-fatal if SecureStore write fails mid-session.
    }
    return { ok: true, mode: 'primary', wrapKeyHex: primary.k };
  }

  return { ok: false, error: 'Code incorrect.' };
}

export type PurgeResult = {
  ok: true;
  exited: boolean;
};

/**
 * Emergency wipe: keys, both DBs, in-memory caches/tokens, then optional exit.
 */
export async function executeDuressPurge(
  options?: Partial<SecurityVaultOptions>,
): Promise<PurgeResult> {
  const opts = {
    ...(await getSecurityVaultOptions()),
    ...options,
  };

  try {
    getRelayClient().disconnect();
  } catch {
    // ignore
  }
  try {
    clearActiveCircuit();
  } catch {
    // ignore
  }

  stopEphemeralJanitor();
  clearSessionLock();
  clearIdentitySessionCache();
  lockVaultSession();
  resetVaultProfile();

  try {
    await closeActiveVaultDatabase();
  } catch {
    // ignore
  }

  try {
    await destroyAllVaultDatabases();
  } catch {
    // ignore
  }

  await wipeDbWrapKey().catch(() => undefined);
  await wipeStoredIdentity().catch(() => undefined);

  for (const key of SLOT_KEYS) {
    await deleteSecretQuiet(key);
  }
  await deleteSecretQuiet(OPTS_KEY);
  await deleteSecretQuiet(FRIENDS_KEY);
  await deleteSecretQuiet(BLOCKLIST_KEY);
  await deleteSecretQuiet(STORE_KEYS.IDENTITY_OT_ACTIVE);
  await deleteSecretQuiet(STORE_KEYS.IDENTITY_QR_PREFS);
  await deleteSecretQuiet(STORE_KEYS.DB_WRAP_KEY);
  await deleteSecretQuiet(PREFS_KEY);

  clearMediaVaultKeyCache();
  clearMediaVaultPreviewCache();
  memoryConversationStore.clearAll();
  memoryMessageStore.clearAll();
  memoryMediaStore.clearAll();

  cachedOpts = null;

  let exited = false;
  if (opts.exitAfterPurge && Platform.OS !== 'web') {
    try {
      BackHandler.exitApp();
      exited = true;
    } catch {
      exited = false;
    }
  }

  return { ok: true, exited };
}

export const VAULT_PIN_MIN_LEN = PIN_MIN;
export const VAULT_PIN_MAX_LEN = PIN_MAX;
