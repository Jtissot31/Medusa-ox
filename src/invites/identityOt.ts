/**
 * One-time identity QR tokens — owner-side activeOtToken + Ed25519 binding.
 */
import * as Crypto from 'expo-crypto';

import { bytesToHex, utf8 } from '../crypto/bytes';
import {
  signEd25519Hex,
  verifyEd25519Hex,
  type IdentityKeypair,
  publicKeysHex,
} from '../crypto';
import {
  STORE_KEYS,
  deviceBoundOptions,
  getSecret,
  setSecret,
} from '../storage/secureStore';

import { buildIdentityUrl, type IdentityBundleV1 } from './payload';
import { INVITE_TOKEN_HEX_LENGTH, isInviteToken } from './token';

export type ActiveOtRecord = {
  otToken: string;
  issuedAt: number;
};

/** Active OT plus signed identity URL for QR rendering. */
export type MintedIdentityOt = ActiveOtRecord & {
  url: string;
  otSig: string;
};

type OtListener = (minted: MintedIdentityOt) => void;

const listeners = new Set<OtListener>();

function notify(minted: MintedIdentityOt): void {
  for (const listener of listeners) {
    listener(minted);
  }
}

export function subscribeIdentityOt(listener: OtListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Alias used by Contacts / Ma clé publique screens. */
export const subscribeIdentityOtRotate = subscribeIdentityOt;

export function identityOtSignMessage(otToken: string, fingerprint: string): Uint8Array {
  return utf8(
    `MEDUSA-OX-OT-v1:${otToken.trim().toLowerCase()}:${fingerprint.trim().toLowerCase()}`,
  );
}

export function signIdentityOtToken(
  identity: IdentityKeypair,
  otToken: string,
): string {
  return signEd25519Hex(
    identity.ed25519SecretKey,
    identityOtSignMessage(otToken, identity.fingerprint),
  );
}

export function verifyIdentityOtToken(
  ed25519PublicKeyHex: string,
  fingerprint: string,
  otToken: string,
  otSigHex: string,
): boolean {
  return verifyEd25519Hex(
    ed25519PublicKeyHex,
    identityOtSignMessage(otToken, fingerprint),
    otSigHex,
  );
}

async function generateOtToken(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(32);
  const token = bytesToHex(bytes);
  if (token.length !== INVITE_TOKEN_HEX_LENGTH || !isInviteToken(token)) {
    throw new Error('Génération du jeton QR à usage unique échouée.');
  }
  return token.toLowerCase();
}

function parseStored(raw: string | null): ActiveOtRecord | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveOtRecord> & { ot?: string };
    const otToken =
      typeof parsed.otToken === 'string'
        ? parsed.otToken
        : typeof parsed.ot === 'string'
          ? parsed.ot
          : '';
    if (isInviteToken(otToken) && typeof parsed.issuedAt === 'number') {
      return {
        otToken: otToken.toLowerCase(),
        issuedAt: parsed.issuedAt,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function mintFromRecord(
  identity: IdentityKeypair,
  record: ActiveOtRecord,
): MintedIdentityOt {
  const keys = publicKeysHex(identity);
  const otSig = signIdentityOtToken(identity, record.otToken);
  const url = buildIdentityUrl(
    {
      fingerprint: keys.fingerprint,
      ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
      x25519PublicKeyHex: keys.x25519PublicKeyHex,
    },
    record.otToken,
    otSig,
  );
  return { ...record, otSig, url };
}

export async function getActiveIdentityOt(): Promise<ActiveOtRecord | null> {
  const raw = await getSecret(STORE_KEYS.IDENTITY_OT_ACTIVE, deviceBoundOptions());
  return parseStored(raw);
}

export async function rotateIdentityOt(
  identity: IdentityKeypair,
): Promise<MintedIdentityOt> {
  const next: ActiveOtRecord = {
    otToken: await generateOtToken(),
    issuedAt: Date.now(),
  };
  await setSecret(
    STORE_KEYS.IDENTITY_OT_ACTIVE,
    JSON.stringify(next),
    deviceBoundOptions(),
  );
  const minted = mintFromRecord(identity, next);
  notify(minted);
  return minted;
}

/** @deprecated Prefer rotateIdentityOt(identity) */
export async function rotateActiveIdentityOt(
  identity: IdentityKeypair,
): Promise<MintedIdentityOt> {
  return rotateIdentityOt(identity);
}

/** Return current active OT (+ URL), creating one if missing. */
export async function ensureActiveIdentityOt(
  identity: IdentityKeypair,
): Promise<MintedIdentityOt> {
  const existing = await getActiveIdentityOt();
  if (existing) {
    return mintFromRecord(identity, existing);
  }
  return rotateIdentityOt(identity);
}

/** Build identity URL embedding the current active OT + signature. */
export async function buildSignedIdentityUrl(
  identity: IdentityKeypair,
): Promise<string> {
  const minted = await ensureActiveIdentityOt(identity);
  return minted.url;
}

/** Constant-time hex compare (same length). */
export function otTokensEqual(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left.length !== right.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

export type IdentityQrPrefs = {
  /** When true, QR is inactive — redeems are rejected. */
  qrDisabled: boolean;
  /** When true, successful redeem does not rotate the OT. */
  qrPersistent: boolean;
};

export const DEFAULT_IDENTITY_QR_PREFS: IdentityQrPrefs = {
  qrDisabled: false,
  qrPersistent: false,
};

type PrefsListener = (prefs: IdentityQrPrefs) => void;

const prefsListeners = new Set<PrefsListener>();

function notifyPrefs(prefs: IdentityQrPrefs): void {
  for (const listener of prefsListeners) {
    listener(prefs);
  }
}

export function subscribeIdentityQrPrefs(listener: PrefsListener): () => void {
  prefsListeners.add(listener);
  return () => prefsListeners.delete(listener);
}

function parsePrefs(raw: string | null): IdentityQrPrefs {
  if (!raw) {
    return { ...DEFAULT_IDENTITY_QR_PREFS };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<IdentityQrPrefs>;
    return {
      qrDisabled: parsed.qrDisabled === true,
      qrPersistent: parsed.qrPersistent === true,
    };
  } catch {
    return { ...DEFAULT_IDENTITY_QR_PREFS };
  }
}

export async function getIdentityQrPrefs(): Promise<IdentityQrPrefs> {
  const raw = await getSecret(STORE_KEYS.IDENTITY_QR_PREFS, deviceBoundOptions());
  return parsePrefs(raw);
}

export async function setIdentityQrPrefs(
  patch: Partial<IdentityQrPrefs>,
): Promise<IdentityQrPrefs> {
  const current = await getIdentityQrPrefs();
  const next: IdentityQrPrefs = {
    qrDisabled:
      typeof patch.qrDisabled === 'boolean'
        ? patch.qrDisabled
        : current.qrDisabled,
    qrPersistent:
      typeof patch.qrPersistent === 'boolean'
        ? patch.qrPersistent
        : current.qrPersistent,
  };
  await setSecret(
    STORE_KEYS.IDENTITY_QR_PREFS,
    JSON.stringify(next),
    deviceBoundOptions(),
  );
  notifyPrefs(next);
  return next;
}

/** Verify scanned identity bundle carries a valid signed OT claim. */
export function assertValidIdentityOtBundle(bundle: IdentityBundleV1): void {
  const otToken = bundle.otToken;
  if (!otToken || !isInviteToken(otToken)) {
    throw new Error(
      'Ce QR d’identité est incomplet. Demandez un nouveau QR MEDUSA OX.',
    );
  }
  if (!bundle.otSig || !/^[0-9a-f]{128}$/i.test(bundle.otSig)) {
    throw new Error('QR d’identité non signé ou signature invalide.');
  }
  const ok = verifyIdentityOtToken(
    bundle.identity.ed25519PublicKeyHex,
    bundle.identity.fingerprint,
    otToken,
    bundle.otSig,
  );
  if (!ok) {
    throw new Error('Signature du QR d’identité invalide.');
  }
}

export type OtConsumeStatus = 'ok' | 'used' | 'invalid' | 'disabled';

/**
 * If QR is disabled → `disabled`.
 * If `otToken` matches active token → `ok` (rotate unless persistent).
 * Otherwise → `used` (stale / photo replay) or `invalid`.
 */
export async function consumeActiveOtIfMatch(
  identity: IdentityKeypair,
  otToken: string,
): Promise<{ status: OtConsumeStatus; next?: MintedIdentityOt }> {
  const prefs = await getIdentityQrPrefs();
  if (prefs.qrDisabled) {
    return { status: 'disabled' };
  }

  const normalized = otToken.trim().toLowerCase();
  if (!isInviteToken(normalized)) {
    return { status: 'invalid' };
  }
  const active = await getActiveIdentityOt();
  if (!active) {
    return { status: 'invalid' };
  }
  if (!otTokensEqual(active.otToken, normalized)) {
    return { status: 'used' };
  }
  if (prefs.qrPersistent) {
    return { status: 'ok' };
  }
  const next = await rotateIdentityOt(identity);
  return { status: 'ok', next };
}
