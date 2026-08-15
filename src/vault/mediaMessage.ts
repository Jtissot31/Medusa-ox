/**
 * Vault → chat media payloads.
 * Bytes travel only inside the existing E2E message body (encryptDmPayload / Sender Key).
 */
import { wipeBytes } from '../crypto/bytes';
import type { IdentityKeypair } from '../crypto';

import { getMediaVault } from './mediaVault';
import type { MediaKind } from './mediaTypes';

export const VAULT_MEDIA_PREFIX = 'OXMEDIA:1:';

/** Soft cap — keeps encrypted chat rows from ballooning. */
export const VAULT_MEDIA_MAX_BYTES = 1_500_000;

export type VaultMediaPayload = {
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  dataBase64: string;
};

export function encodeVaultMediaMessage(payload: VaultMediaPayload): string {
  return `${VAULT_MEDIA_PREFIX}${JSON.stringify(payload)}`;
}

export function parseVaultMediaMessage(body: string): VaultMediaPayload | null {
  if (!body.startsWith(VAULT_MEDIA_PREFIX)) {
    return null;
  }
  try {
    const parsed = JSON.parse(body.slice(VAULT_MEDIA_PREFIX.length)) as Partial<VaultMediaPayload>;
    if (
      !parsed ||
      (parsed.kind !== 'image' &&
        parsed.kind !== 'video' &&
        parsed.kind !== 'audio' &&
        parsed.kind !== 'file') ||
      typeof parsed.mimeType !== 'string' ||
      typeof parsed.dataBase64 !== 'string'
    ) {
      return null;
    }
    return {
      kind: parsed.kind,
      mimeType: parsed.mimeType,
      filename: typeof parsed.filename === 'string' ? parsed.filename : null,
      dataBase64: parsed.dataBase64,
    };
  } catch {
    return null;
  }
}

export function vaultMediaDisplayLabel(payload: VaultMediaPayload): string {
  const name = payload.filename?.trim();
  if (payload.kind === 'image') {
    return name ? `Photo · ${name}` : 'Photo';
  }
  if (payload.kind === 'video') {
    return name ? `Vidéo · ${name}` : 'Vidéo';
  }
  if (payload.kind === 'audio') {
    return name ? `Audio · ${name}` : 'Audio';
  }
  return name ? `Fichier · ${name}` : 'Fichier';
}

/** Preview-safe body for chat list / bubbles (never dump base64). */
export function messageBodyForDisplay(body: string): string {
  // OXMEDIA:2 — keys-only envelope (ciphertext out-of-band).
  if (body.startsWith('OXMEDIA:2:')) {
    try {
      const parsed = JSON.parse(body.slice('OXMEDIA:2:'.length)) as {
        kind?: string;
      };
      if (parsed?.kind === 'image') {
        return 'Photo sécurisée';
      }
      if (parsed?.kind === 'video') {
        return 'Vidéo sécurisée';
      }
      if (parsed?.kind === 'audio') {
        return 'Audio sécurisé';
      }
      if (parsed?.kind === 'file') {
        return 'Fichier sécurisé';
      }
    } catch {
      /* fall through */
    }
    return 'Média sécurisé';
  }
  const media = parseVaultMediaMessage(body);
  if (media) {
    return vaultMediaDisplayLabel(media);
  }
  // Lazy import avoided — friends control prefix is stable.
  if (body.startsWith('OXFRIEND:1:')) {
    try {
      const parsed = JSON.parse(body.slice('OXFRIEND:1:'.length)) as {
        t?: string;
      };
      if (parsed?.t === 'request') {
        return 'Demande de contact';
      }
      if (parsed?.t === 'accept') {
        return 'Demande de contact acceptée';
      }
      if (parsed?.t === 'refuse') {
        return 'Demande de contact ignorée';
      }
    } catch {
      /* fall through */
    }
    return 'Demande de contact';
  }
  return body;
}

/**
 * Decrypt selected vault items and send each as a hermetic OXMEDIA:2 message.
 * Clean → encrypt (ephemeral MediaKey) → ciphertext staging → keys via E2EE.
 */
export async function sendVaultItemsToConversation(
  identity: IdentityKeypair,
  conversationId: string,
  itemIds: string[],
): Promise<void> {
  const { sendHermeticMediaMessage } = await import('../services/media/hermeticPipeline');
  const vault = getMediaVault();
  for (const id of itemIds) {
    const decrypted = await vault.decryptItem(id);
    if (!decrypted) {
      throw new Error('Média introuvable dans le coffre.');
    }
    try {
      // Soft cap for inline-fallback path; relay staging allows larger blobs.
      if (decrypted.bytes.byteLength > VAULT_MEDIA_MAX_BYTES * 40) {
        const label = decrypted.item.filename?.trim() || 'média';
        throw new Error(`« ${label} » est trop volumineux pour l’envoi.`);
      }
      await sendHermeticMediaMessage(identity, conversationId, {
        bytes: decrypted.bytes,
        kind: decrypted.item.kind,
        placeholder: '#1C1C20',
      });
    } finally {
      wipeBytes(decrypted.bytes);
    }
  }
}
