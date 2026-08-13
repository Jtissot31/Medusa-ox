import { APP_SCHEME, IDENTITY_HTTPS_BASE, INVITE_HTTPS_BASE } from '../config/domain';
import type { ConversationKind, PublicIdentityBundle } from '../conversations/types';

import { base64UrlToUtf8, utf8ToBase64Url } from './base64url';
import { isInviteToken } from './token';

/**
 * Compact invite bundle embedded in QR (offline Phase 3 — no relay yet).
 * URL always exposes `token` (64 hex) as required by Module B.
 */
export type InviteBundleV1 = {
  v: 1;
  kind: ConversationKind;
  token: string;
  conversationId: string;
  title: string | null;
  inviter: PublicIdentityBundle;
  /** JSON string of SealedSenderKey (groups only), hex-wrapped in seal fields. */
  senderKeySeal?: {
    ciphertextHex: string;
    nonceHex: string;
    ephX25519PublicKeyHex?: string;
  };
};

export type IdentityBundleV1 = {
  v: 1;
  type: 'identity';
  identity: PublicIdentityBundle;
  /** One-time token — invalid after successful redeem + owner rotation. */
  otToken: string;
  /** Ed25519 signature over MEDUSA-OX-OT-v1:otToken:fingerprint. */
  otSig: string;
};

export type ParsedScan =
  | { type: 'invite'; bundle: InviteBundleV1; url: string }
  | { type: 'identity'; bundle: IdentityBundleV1; url: string };

export function buildInviteUrl(bundle: InviteBundleV1): string {
  const payload = utf8ToBase64Url(JSON.stringify(bundle));
  return `${INVITE_HTTPS_BASE}?token=${bundle.token}&p=${payload}`;
}

export function buildInviteDeepLink(bundle: InviteBundleV1): string {
  const payload = utf8ToBase64Url(JSON.stringify(bundle));
  return `${APP_SCHEME}://invite?token=${bundle.token}&p=${payload}`;
}

export function buildIdentityUrl(
  identity: PublicIdentityBundle,
  otToken: string,
  otSig: string,
): string {
  const bundle: IdentityBundleV1 = {
    v: 1,
    type: 'identity',
    identity,
    otToken: otToken.toLowerCase(),
    otSig: otSig.toLowerCase(),
  };
  const payload = utf8ToBase64Url(JSON.stringify(bundle));
  return `${IDENTITY_HTTPS_BASE}?fp=${encodeURIComponent(identity.fingerprint)}&ot=${bundle.otToken}&p=${payload}`;
}

export function parseScannedPayload(raw: string): ParsedScan {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return parseJsonBundle(trimmed, trimmed);
  }

  const token = url.searchParams.get('token');
  const p = url.searchParams.get('p');
  if (!p) {
    if (token && isInviteToken(token)) {
      throw new Error(
        'Invitation incomplète (pas de bundle hors-ligne). Demandez un QR MEDUSA OX Phase 3.',
      );
    }
    throw new Error('QR non reconnu (pas de charge utile MEDUSA OX).');
  }

  return parseJsonBundle(base64UrlToUtf8(p), trimmed);
}

function parseJsonBundle(json: string, url: string): ParsedScan {
  let data: unknown;
  try {
    data = JSON.parse(json) as unknown;
  } catch {
    throw new Error('Charge utile QR invalide.');
  }

  if (!data || typeof data !== 'object') {
    throw new Error('Charge utile QR invalide.');
  }

  const record = data as Record<string, unknown>;

  if (record.type === 'identity' || ('identity' in record && !('token' in record))) {
    const identity = (record as IdentityBundleV1).identity;
    assertIdentity(identity);
    const otTokenRaw =
      typeof record.otToken === 'string'
        ? record.otToken
        : typeof record.ot === 'string'
          ? record.ot
          : '';
    const otToken = otTokenRaw.trim().toLowerCase();
    const otSig =
      typeof record.otSig === 'string' ? record.otSig.trim().toLowerCase() : '';
    if (!otToken || !isInviteToken(otToken)) {
      throw new Error(
        'Ce QR d’identité est obsolète (jeton manquant). Demandez un nouveau QR.',
      );
    }
    if (!otSig || !/^[0-9a-f]{128}$/i.test(otSig)) {
      throw new Error('Signature du QR d’identité manquante ou invalide.');
    }
    return {
      type: 'identity',
      bundle: {
        v: 1,
        type: 'identity',
        identity,
        otToken,
        otSig,
      },
      url,
    };
  }

  const invite = record as InviteBundleV1;
  if (invite.v !== 1 || (invite.kind !== 'dm' && invite.kind !== 'group')) {
    throw new Error('Version d’invitation non supportée.');
  }
  if (!isInviteToken(invite.token)) {
    throw new Error('Jeton d’invitation invalide (64 caractères hex attendus).');
  }
  if (!invite.conversationId || typeof invite.conversationId !== 'string') {
    throw new Error('ID de conversation manquant.');
  }
  assertIdentity(invite.inviter);
  return { type: 'invite', bundle: invite, url };
}

function assertIdentity(identity: PublicIdentityBundle | undefined): void {
  if (
    !identity ||
    typeof identity.fingerprint !== 'string' ||
    !identity.fingerprint.startsWith('ox:') ||
    typeof identity.ed25519PublicKeyHex !== 'string' ||
    identity.ed25519PublicKeyHex.length !== 64 ||
    typeof identity.x25519PublicKeyHex !== 'string' ||
    identity.x25519PublicKeyHex.length !== 64
  ) {
    throw new Error('Identité publique invalide dans le QR.');
  }
}
