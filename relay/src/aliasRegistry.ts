/**
 * Relay-side blind-index alias registry.
 * Stores BlindIndex → Pending_Box_ID only — never plaintext alias.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const ALIAS_SERVER_SALT =
  process.env.OX_ALIAS_SERVER_SALT?.trim() ||
  'MEDUSA-OX-ALIAS-SERVER-SALT-v1';

export const ALIAS_OWNERSHIP_PREFIX = 'MEDUSA-OX-ALIAS-OWNERSHIP-v1';
export const ALIAS_REGEN_PREFIX = 'MEDUSA-OX-ALIAS-REGEN-v1';

export type RelayAliasStatus = 'ACTIVE' | 'PAUSED';

export type AliasRegistryEntry = {
  blindIndex: string;
  pendingBoxId: string;
  ed25519PublicKeyHex: string;
  status: RelayAliasStatus;
  registeredAt: number;
  updatedAt: number;
};

const registry = new Map<string, AliasRegistryEntry>();

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function hexToBytes(hex: string): Uint8Array {
  const h = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(h) || h.length % 2 !== 0) {
    throw new Error('Hex invalide.');
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function normalizeBlindIndex(raw: string): string | null {
  const bi = raw.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(bi)) {
    return null;
  }
  return bi;
}

export function normalizeEd25519PublicKeyHex(raw: string): string | null {
  const pk = raw.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pk)) {
    return null;
  }
  return pk;
}

export function normalizeSignatureHex(raw: string): string | null {
  const sig = raw.trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(sig)) {
    return null;
  }
  return sig;
}

function ownershipMessage(
  blindIndex: string,
  status: RelayAliasStatus,
): Uint8Array {
  return utf8(`${ALIAS_OWNERSHIP_PREFIX}:${blindIndex}:${status}`);
}

function regenMessage(oldBlindIndex: string, newBlindIndex: string): Uint8Array {
  return utf8(`${ALIAS_REGEN_PREFIX}:${oldBlindIndex}:${newBlindIndex}`);
}

export function verifyOwnershipSignature(params: {
  blindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
  status: RelayAliasStatus;
}): boolean {
  try {
    const msg = ownershipMessage(params.blindIndex, params.status);
    const pk = hexToBytes(params.ed25519PublicKeyHex);
    const sig = hexToBytes(params.signatureHex);
    return ed25519.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

export function verifyRegenSignature(params: {
  oldBlindIndex: string;
  newBlindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
}): boolean {
  try {
    const msg = regenMessage(params.oldBlindIndex, params.newBlindIndex);
    const pk = hexToBytes(params.ed25519PublicKeyHex);
    const sig = hexToBytes(params.signatureHex);
    return ed25519.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

/** Server-side blind index recompute (for tests / diagnostics only). */
export function computeBlindIndexForAlias(
  aliasLower: string,
  salt: string = ALIAS_SERVER_SALT,
): string {
  const key = utf8(salt);
  const message = utf8(aliasLower);
  const digest = hmac(sha256, key, message);
  return Buffer.from(digest).toString('hex');
}

export function getAliasRegistryEntry(
  blindIndex: string,
): AliasRegistryEntry | undefined {
  return registry.get(blindIndex);
}

export function registerBlindIndex(params: {
  blindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
  status: RelayAliasStatus;
}): AliasRegistryEntry {
  const bi = normalizeBlindIndex(params.blindIndex);
  const pk = normalizeEd25519PublicKeyHex(params.ed25519PublicKeyHex);
  const sig = normalizeSignatureHex(params.signatureHex);
  if (!bi || !pk || !sig) {
    throw new Error('Champs alias invalides.');
  }
  if (
    !verifyOwnershipSignature({
      blindIndex: bi,
      ed25519PublicKeyHex: pk,
      signatureHex: sig,
      status: params.status,
    })
  ) {
    throw new Error('Signature de propriété invalide.');
  }

  const existing = registry.get(bi);
  if (existing && existing.ed25519PublicKeyHex !== pk) {
    throw new Error('Blind index déjà enregistré par une autre identité.');
  }

  const now = Date.now();
  const entry: AliasRegistryEntry = {
    blindIndex: bi,
    pendingBoxId: bi,
    ed25519PublicKeyHex: pk,
    status: params.status,
    registeredAt: existing?.registeredAt ?? now,
    updatedAt: now,
  };
  registry.set(bi, entry);
  return entry;
}

export function toggleBlindIndex(params: {
  blindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
  status: RelayAliasStatus;
}): AliasRegistryEntry {
  const bi = normalizeBlindIndex(params.blindIndex);
  const pk = normalizeEd25519PublicKeyHex(params.ed25519PublicKeyHex);
  const sig = normalizeSignatureHex(params.signatureHex);
  if (!bi || !pk || !sig) {
    throw new Error('Champs alias invalides.');
  }
  const existing = registry.get(bi);
  if (!existing || existing.ed25519PublicKeyHex !== pk) {
    throw new Error('Blind index introuvable.');
  }
  if (
    !verifyOwnershipSignature({
      blindIndex: bi,
      ed25519PublicKeyHex: pk,
      signatureHex: sig,
      status: params.status,
    })
  ) {
    throw new Error('Signature de propriété invalide.');
  }
  existing.status = params.status;
  existing.updatedAt = Date.now();
  registry.set(bi, existing);
  return existing;
}

export function regenerateBlindIndex(params: {
  oldBlindIndex: string;
  newBlindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
  status?: RelayAliasStatus;
}): AliasRegistryEntry {
  const oldBi = normalizeBlindIndex(params.oldBlindIndex);
  const newBi = normalizeBlindIndex(params.newBlindIndex);
  const pk = normalizeEd25519PublicKeyHex(params.ed25519PublicKeyHex);
  const sig = normalizeSignatureHex(params.signatureHex);
  if (!oldBi || !newBi || !pk || !sig) {
    throw new Error('Champs alias invalides.');
  }
  const existing = registry.get(oldBi);
  if (!existing || existing.ed25519PublicKeyHex !== pk) {
    throw new Error('Ancien blind index introuvable.');
  }
  if (
    !verifyRegenSignature({
      oldBlindIndex: oldBi,
      newBlindIndex: newBi,
      ed25519PublicKeyHex: pk,
      signatureHex: sig,
    })
  ) {
    throw new Error('Signature de régénération invalide.');
  }
  if (registry.has(newBi) && newBi !== oldBi) {
    const other = registry.get(newBi);
    if (other && other.ed25519PublicKeyHex !== pk) {
      throw new Error('Nouveau blind index déjà pris.');
    }
  }

  registry.delete(oldBi);
  const now = Date.now();
  const entry: AliasRegistryEntry = {
    blindIndex: newBi,
    pendingBoxId: newBi,
    ed25519PublicKeyHex: pk,
    status: params.status ?? 'ACTIVE',
    registeredAt: now,
    updatedAt: now,
  };
  registry.set(newBi, entry);
  return entry;
}

export function deleteBlindIndex(params: {
  blindIndex: string;
  ed25519PublicKeyHex: string;
  signatureHex: string;
}): boolean {
  const bi = normalizeBlindIndex(params.blindIndex);
  const pk = normalizeEd25519PublicKeyHex(params.ed25519PublicKeyHex);
  const sig = normalizeSignatureHex(params.signatureHex);
  if (!bi || !pk || !sig) {
    throw new Error('Champs alias invalides.');
  }
  const existing = registry.get(bi);
  if (!existing || existing.ed25519PublicKeyHex !== pk) {
    throw new Error('Blind index introuvable.');
  }
  // Delete proof uses PAUSED status in ownership message (client convention).
  if (
    !verifyOwnershipSignature({
      blindIndex: bi,
      ed25519PublicKeyHex: pk,
      signatureHex: sig,
      status: 'PAUSED',
    })
  ) {
    throw new Error('Signature de suppression invalide.');
  }
  registry.delete(bi);
  return true;
}

export function listAliasRegistry(): AliasRegistryEntry[] {
  return [...registry.values()];
}

export function aliasRegistryStats(): {
  total: number;
  active: number;
  paused: number;
} {
  let active = 0;
  let paused = 0;
  for (const entry of registry.values()) {
    if (entry.status === 'ACTIVE') {
      active++;
    } else {
      paused++;
    }
  }
  return { total: registry.size, active, paused };
}

export function isAliasMailboxActive(blindIndex: string): boolean {
  const bi = normalizeBlindIndex(blindIndex);
  if (!bi) {
    return true;
  }
  const entry = registry.get(bi);
  if (!entry) {
    return true;
  }
  return entry.status === 'ACTIVE';
}
