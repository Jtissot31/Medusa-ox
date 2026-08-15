/**
 * Duress / decoy / primary PIN vault.
 *
 * - PIN → KEK via Argon2id (v2) or legacy PBKDF2-SHA256 (v1); wrap AES-256-GCM.
 * - Three identical SecureStore slots (a/b/c); unlock tries all (constant-time-ish).
 * - Duress slot carries no DB key — match triggers full purge.
 * - New seals: Argon2id m=4096 / t=1 / p=1 + app pepper + device salt (~100–300 ms).
 * - Legacy v1 PBKDF2 slots still open (dual-read). Kill-switch wipe at 5 failures.
 *
 * Native: SecureStore + SQLCipher. Web: degraded (localStorage / no wipe guarantee).
 */
import { gcm } from '@noble/ciphers/aes.js';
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
  tryGetSecret,
} from '../../storage/secureStore';
import { clearMediaVaultKeyCache } from '../../vault/mediaCrypto';
import { memoryMediaStore } from '../../vault/mediaMemory';
import { clearMediaVaultPreviewCache } from '../../vault/mediaVault';
import {
  closeActiveVaultDatabase,
  destroyAllVaultDatabases,
  resetVaultProfile,
} from '../database/dbManager';
import {
  checkPinLockout,
  clearPinAttempts,
  recordPinFailure,
  wipePinAttemptState,
} from './pinAttemptGuard';
import { AUTH_INVALID_FR } from './pinAttemptPolicy';
import {
  ARGON2_VAULT_PIN,
  clearVaultKdfCaches,
  deriveKekArgon2id,
  deriveKekPbkdf2,
  PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS_LEGACY,
  pbkdf2IterationsForLegacyRecord,
  VAULT_SLOT_VERSION_ARGON2,
  VAULT_SLOT_VERSION_PBKDF2,
  wipeVaultDeviceSalt,
  WRAP_KEY_LEN,
} from './vaultPinKdf';
import {
  clearWordGuardCache,
  isWordGuardConfigured,
  wipeWordGuard,
} from './wordGuard';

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

const SALT_LEN = 16;
const NONCE_LEN = 12;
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
  /** Wipe-on-fail / autodestruction triggered — local vault purged. */
  | { ok: true; mode: 'wiped' }
  | { ok: false; error: string; lockedUntil?: number };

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
  /** 1 = legacy PBKDF2; 2 = Argon2id + pepper. */
  v: typeof VAULT_SLOT_VERSION_PBKDF2 | typeof VAULT_SLOT_VERSION_ARGON2;
  saltHex: string;
  nonceHex: string;
  ctHex: string;
  /** PBKDF2 iterations (v1 only); omit = legacy 120k. */
  c?: number;
  /** Explicit KDF id (v2). */
  kdf?: 'argon2id' | 'pbkdf2';
  /** Argon2 memory (KiB), time, parallelism — sealed with v2. */
  m?: number;
  t?: number;
  p?: number;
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

/**
 * RAM cache of sealed slot records for one unlock session — avoids repeated
 * SecureStore disk reads while verifying PIN then words.
 */
let slotRecordCache: (SlotRecord | null)[] | null = null;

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

async function randomHex(bytes: number): Promise<string> {
  return bytesToHex(await Crypto.getRandomBytesAsync(bytes));
}

function encodeSlot(record: SlotRecord): string {
  return JSON.stringify(record);
}

function isWellFormedSlot(rec: SlotRecord): boolean {
  return (
    /^[0-9a-f]{32}$/i.test(rec.saltHex) &&
    /^[0-9a-f]{24}$/i.test(rec.nonceHex) &&
    /^[0-9a-f]{32,}$/i.test(rec.ctHex) &&
    rec.ctHex.length % 2 === 0
  );
}

function parseSlot(raw: string | null): SlotRecord | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SlotRecord>;
    if (
      (parsed.v !== 1 && parsed.v !== 2) ||
      typeof parsed.saltHex !== 'string' ||
      typeof parsed.nonceHex !== 'string' ||
      typeof parsed.ctHex !== 'string'
    ) {
      return null;
    }
    const record: SlotRecord = {
      v: parsed.v,
      saltHex: parsed.saltHex,
      nonceHex: parsed.nonceHex,
      ctHex: parsed.ctHex,
    };
    if (typeof parsed.c === 'number' && Number.isInteger(parsed.c)) {
      record.c = parsed.c;
    }
    if (parsed.kdf === 'argon2id' || parsed.kdf === 'pbkdf2') {
      record.kdf = parsed.kdf;
    }
    if (typeof parsed.m === 'number' && Number.isInteger(parsed.m)) {
      record.m = parsed.m;
    }
    if (typeof parsed.t === 'number' && Number.isInteger(parsed.t)) {
      record.t = parsed.t;
    }
    if (typeof parsed.p === 'number' && Number.isInteger(parsed.p)) {
      record.p = parsed.p;
    }
    return isWellFormedSlot(record) ? record : null;
  } catch {
    return null;
  }
}

async function deriveKekForRecord(
  pin: string,
  salt: Uint8Array,
  record: SlotRecord,
): Promise<Uint8Array> {
  if (record.v === VAULT_SLOT_VERSION_ARGON2 || record.kdf === 'argon2id') {
    return deriveKekArgon2id(pin, salt, {
      t: record.t ?? ARGON2_VAULT_PIN.t,
      m: record.m ?? ARGON2_VAULT_PIN.m,
      p: record.p ?? ARGON2_VAULT_PIN.p,
    });
  }
  return deriveKekPbkdf2(
    pin,
    salt,
    pbkdf2IterationsForLegacyRecord(record.c),
  );
}

async function sealPayload(
  pin: string,
  payload: SlotPayload,
): Promise<SlotRecord> {
  const salt = await Crypto.getRandomBytesAsync(SALT_LEN);
  const nonce = await Crypto.getRandomBytesAsync(NONCE_LEN);
  const kek = await deriveKekArgon2id(pin, salt);
  try {
    const aes = gcm(kek, nonce);
    const ct = aes.encrypt(utf8(JSON.stringify(payload)));
    return {
      v: VAULT_SLOT_VERSION_ARGON2,
      saltHex: bytesToHex(salt),
      nonceHex: bytesToHex(nonce),
      ctHex: bytesToHex(ct),
      kdf: 'argon2id',
      m: ARGON2_VAULT_PIN.m,
      t: ARGON2_VAULT_PIN.t,
      p: ARGON2_VAULT_PIN.p,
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
    kek = await deriveKekForRecord(pin, salt, record);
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

export function clearVaultSlotCache(): void {
  slotRecordCache = null;
}

async function readAllSlots(
  options?: { bypassCache?: boolean },
): Promise<(SlotRecord | null)[]> {
  if (!options?.bypassCache && slotRecordCache) {
    return slotRecordCache;
  }
  const slots = await Promise.all(
    SLOT_KEYS.map((key) => getSecretQuiet(key).then(parseSlot)),
  );
  slotRecordCache = slots;
  return slots;
}

async function writeSlot(index: number, record: SlotRecord): Promise<void> {
  const key = SLOT_KEYS[index];
  if (!key) {
    throw new Error('Emplacement coffre invalide.');
  }
  clearVaultSlotCache();
  await setSecret(key, encodeSlot(record));
  // Refresh cache entry after write.
  if (!slotRecordCache) {
    slotRecordCache = [null, null, null];
  }
  slotRecordCache[index] = record;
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

/**
 * Wipe PIN slots, vault opts, word-guard, and pin-attempt state so the next
 * gate reconcile returns first-run PinSetup. Does not exit the app and does
 * not wipe the long-term identity seed (unlike full duress purge).
 */
export async function resetLocalVaultGate(): Promise<void> {
  clearVaultSlotCache();
  clearWordGuardCache();
  clearVaultKdfCaches();
  for (const key of SLOT_KEYS) {
    await deleteSecretQuiet(key);
  }
  await deleteSecretQuiet(OPTS_KEY);
  await wipeWordGuard().catch(() => undefined);
  await wipePinAttemptState().catch(() => undefined);
  cachedOpts = null;
}

async function wipeCorruptPrimaryGate(opts: StoredOpts): Promise<{
  pinConfigured: false;
  wordConfigured: false;
}> {
  clearVaultSlotCache();
  clearWordGuardCache();
  for (const key of SLOT_KEYS) {
    await deleteSecretQuiet(key);
  }
  await wipeWordGuard().catch(() => undefined);
  await wipePinAttemptState().catch(() => undefined);
  await persistOpts({
    ...opts,
    primary: false,
    decoy: false,
    duress: false,
  });
  return { pinConfigured: false, wordConfigured: false };
}

/**
 * Reconcile SecureStore gate flags with real slot records.
 *
 * Partial / crashed first-run (or a false crypto timeout that still wrote
 * SecureStore) can leave `primary: true` without a usable slot / wrap key.
 * Those must return PinSetup — not LockScreen with a false auth error.
 *
 * Never throws — SecureStore soft-failures return first-run flags so the UI
 * can offer PinSetup / « Réinitialiser le coffre » instead of a stuck error.
 */
export async function reconcileVaultGate(): Promise<{
  pinConfigured: boolean;
  wordConfigured: boolean;
}> {
  try {
    const opts = await loadStoredOpts();
    const slots = await readAllSlots({ bypassCache: true });
    const slotIndexOk =
      opts.primarySlot >= 0 && opts.primarySlot < SLOT_KEYS.length;
    const primarySlot = slotIndexOk ? slots[opts.primarySlot] : null;

    const primaryOk = Boolean(opts.primary && primarySlot);
    const decoyOk = Boolean(
      opts.decoy &&
        opts.decoySlot >= 0 &&
        opts.decoySlot < SLOT_KEYS.length &&
        slots[opts.decoySlot],
    );
    const duressOk = Boolean(
      opts.duress &&
        opts.duressSlot >= 0 &&
        opts.duressSlot < SLOT_KEYS.length &&
        slots[opts.duressSlot],
    );

    // Flag without parseable/well-formed primary slot → first-run PinSetup.
    if (opts.primary && !primaryOk) {
      return wipeCorruptPrimaryGate(opts);
    }

    // Sealed primary exists but DB wrap key is missing (not a SecureStore
    // rejection — only an explicit miss / invalid hex). Mid-setup corruption.
    if (primaryOk) {
      const wrap = await tryGetSecret(STORE_KEYS.DB_WRAP_KEY);
      if (
        wrap.ok &&
        (wrap.value == null || !/^[0-9a-f]{64}$/i.test(wrap.value))
      ) {
        return wipeCorruptPrimaryGate(opts);
      }
    }

    const flagsDirty =
      primaryOk !== opts.primary ||
      decoyOk !== opts.decoy ||
      duressOk !== opts.duress;

    if (flagsDirty) {
      await persistOpts({
        ...opts,
        primary: primaryOk,
        decoy: decoyOk,
        duress: duressOk,
      });
    }

    let wordConfigured = false;
    if (primaryOk) {
      wordConfigured = await isWordGuardConfigured();
    } else if (await isWordGuardConfigured()) {
      // Word guard without a verified primary PIN is orphan state.
      await wipeWordGuard().catch(() => undefined);
    }

    return { pinConfigured: primaryOk, wordConfigured };
  } catch {
    return { pinConfigured: false, wordConfigured: false };
  }
}

export async function getPinConfigStatus(): Promise<PinConfigStatus> {
  await reconcileVaultGate();
  const opts = await loadStoredOpts();
  return {
    primary: opts.primary,
    decoy: opts.decoy,
    duress: opts.duress,
    /** Gate requires a verified primary slot — decoy/duress alone is not enough. */
    pinGateEnabled: opts.primary,
    options: {
      shakeToWipe: opts.shakeToWipe,
      exitAfterPurge: opts.exitAfterPurge,
    },
    nativeReady: isSecureStoreSupported() && Platform.OS !== 'web',
  };
}

export async function isVaultPinConfigured(): Promise<boolean> {
  const { pinConfigured } = await reconcileVaultGate();
  return pinConfigured;
}

function yieldCrypto(): Promise<void> {
  return new Promise((resolve) => {
    // Prefer rAF when available (web / RN) so paint can flush; else setTimeout(0).
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

async function ensureSlotSkeleton(): Promise<void> {
  const slots = await readAllSlots({ bypassCache: true });
  for (let i = 0; i < SLOT_KEYS.length; i += 1) {
    if (!slots[i]) {
      try {
        await yieldCrypto();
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
  const slots = await readAllSlots({ bypassCache: true });
  for (const rec of slots) {
    if (!rec) continue;
    await yieldCrypto();
    const opened = await tryOpenSlot(pin, rec);
    if (!opened) continue;
    if (except && opened.t === except) continue;
    throw new Error('Ce code est déjà utilisé. Choisissez-en un autre.');
  }
}

export async function setPrimaryPin(
  pin: string,
): Promise<{ wrapKeyHex: string }> {
  assertPinFormat(pin);
  const opts = await loadStoredOpts();
  const firstPrimary = !opts.primary;

  // CRITICAL (PinSetup → WordGuard): on first-run seal ONE primary slot only.
  // Never KDF-probe leftover junk and never await junk padding before onConfigured.
  if (!opts.primary && !opts.decoy && !opts.duress) {
    clearVaultSlotCache();
    await Promise.all(SLOT_KEYS.map((key) => deleteSecretQuiet(key)));
  } else {
    await assertPinNotColliding(pin, 'p');
  }

  // Let « Enregistrement… » paint once, then a single Argon2id seal.
  await yieldCrypto();
  const wrapKeyHex = await getOrCreateDbWrapKey();
  const target = opts.primarySlot;
  const record = await sealPayload(pin, { t: 'p', k: wrapKeyHex });
  await writeSlot(target, record);
  // First-time primary must re-enroll word guard (never skip to LockScreen
  // with an orphan word-guard commitment from a failed earlier attempt).
  if (firstPrimary) {
    await wipeWordGuard().catch(() => undefined);
  }
  await persistOpts({ ...opts, primary: true });
  // Junk-pad AFTER WordGuard has painted — never compete with the gate transition.
  setTimeout(() => {
    void ensureSlotSkeleton().catch(() => undefined);
  }, 2_000);
  return { wrapKeyHex };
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
  const slots = await readAllSlots({ bypassCache: true });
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
  throw new Error(AUTH_INVALID_FR);
}

export async function clearDuressPin(confirmPin: string): Promise<void> {
  assertPinFormat(confirmPin);
  const slots = await readAllSlots({ bypassCache: true });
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
  throw new Error(AUTH_INVALID_FR);
}

/**
 * Lock-auth kill-switch: always wipe at PIN_FAIL_WIPE_AT (5), independent of
 * the wipe-on-fail preference toggle.
 */
async function rejectFailedPin(): Promise<VaultUnlockSuccess> {
  const failure = await recordPinFailure({ sleep: true });
  if (failure.shouldWipe) {
    try {
      const { executeEmergencyWipe } = await import('./EmergencyWipe');
      await executeEmergencyWipe({ exitAfterPurge: true });
    } catch {
      await executeDuressPurge({ exitAfterPurge: true });
    }
    await wipePinAttemptState();
    clearVaultSlotCache();
    clearWordGuardCache();
    clearVaultKdfCaches();
    return { ok: true, mode: 'wiped' };
  }
  const now = Date.now();
  if (failure.state.lockedUntil > now) {
    return {
      ok: false,
      error: AUTH_INVALID_FR,
      lockedUntil: failure.state.lockedUntil,
    };
  }
  return { ok: false, error: AUTH_INVALID_FR };
}

/**
 * Same anti-bruteforce path as a wrong PIN (word-guard miss, etc.).
 * Identical user-facing error copy — no oracle.
 */
export async function failUnlockAttempt(): Promise<VaultUnlockSuccess> {
  return rejectFailedPin();
}

/** Call after PIN + word guard both succeed. */
export async function confirmUnlockSuccess(): Promise<void> {
  await clearPinAttempts();
  // Keep slot cache warm for the open session; cleared on lock/wipe.
}

export type UnlockWithPinOptions = {
  /**
   * When false, leave the fail counter intact so a later word-guard miss
   * still increments the same anti-bruteforce streak. Default true.
   */
  clearAttemptsOnSuccess?: boolean;
};

/**
 * Unlock with PIN. Always evaluates every slot before returning (no early exit).
 * Error copy is identical for wrong PIN / missing config (no length / digit oracle).
 * Rate-limited: exponential backoff, kill-switch wipe at 5 consecutive failures.
 */
export async function unlockWithPin(
  pin: string,
  options?: UnlockWithPinOptions,
): Promise<VaultUnlockSuccess> {
  const clearAttempts = options?.clearAttemptsOnSuccess !== false;
  const lock = await checkPinLockout();
  if (!lock.ok) {
    return {
      ok: false,
      error: AUTH_INVALID_FR,
      lockedUntil: lock.lockedUntil,
    };
  }

  const formatOk =
    /^\d+$/.test(pin) && pin.length >= PIN_MIN && pin.length <= PIN_MAX;

  // Best-effort constant work: always touch all slots (or dummy KEK) even if format bad.
  // Use session RAM cache after first SecureStore read.
  const slots = await readAllSlots();
  const hits: SlotPayload[] = [];
  const workPin = formatOk ? pin : '0000';

  for (const rec of slots) {
    await yieldCrypto();
    if (!rec) {
      const salt = await Crypto.getRandomBytesAsync(SALT_LEN);
      const kek = await deriveKekArgon2id(workPin, salt);
      wipeBytes(kek);
      wipeBytes(salt);
      continue;
    }
    const opened = await tryOpenSlot(workPin, rec);
    if (formatOk && opened) {
      hits.push(opened);
    }
  }

  if (!formatOk || hits.length === 0) {
    return rejectFailedPin();
  }

  const duress = hits.find((h) => h.t === 'u');
  if (duress) {
    if (clearAttempts) {
      await clearPinAttempts();
    }
    return { ok: true, mode: 'duress' };
  }
  const decoy = hits.find((h) => h.t === 'd');
  if (decoy?.k) {
    if (clearAttempts) {
      await clearPinAttempts();
    }
    return {
      ok: true,
      mode: 'decoy',
      wrapKeyHex: decoy.k,
      identitySeedHex: decoy.id,
    };
  }
  const primary = hits.find((h) => h.t === 'p');
  if (primary?.k) {
    if (clearAttempts) {
      await clearPinAttempts();
    }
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

  return rejectFailedPin();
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

  try {
    const { wipeAllPqRatchetSessions } = await import('./EmergencyWipe');
    await wipeAllPqRatchetSessions();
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

  clearVaultSlotCache();
  clearWordGuardCache();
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
  await wipeWordGuard().catch(() => undefined);
  await wipePinAttemptState();
  await wipeVaultDeviceSalt().catch(() => undefined);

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
/** @deprecated New seals use Argon2id; kept for docs / legacy tooling. */
export const VAULT_PIN_PBKDF2_ITERATIONS = PBKDF2_ITERATIONS;
/** Legacy iteration count when a v1 slot record omits `c`. */
export const VAULT_PIN_PBKDF2_ITERATIONS_LEGACY = PBKDF2_ITERATIONS_LEGACY;
/** Active Argon2id params for newly sealed PIN slots. */
export const VAULT_PIN_ARGON2 = ARGON2_VAULT_PIN;
export { AUTH_INVALID_FR };
