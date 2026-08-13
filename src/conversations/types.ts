/** Conversation + invite domain types (Phase 3). */

export type ConversationKind = 'dm' | 'group';

export type InviteStatus = 'pending' | 'accepted' | 'revoked';

/** Per-channel ephemeral timer (seconds after read → local wipe). null = off. */
export type EphemeralTimerSec = number | null;

export type MemberRole = 'owner' | 'member';

export type ConversationMember = {
  fingerprint: string;
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
  role: MemberRole;
};

export type Conversation = {
  id: string;
  kind: ConversationKind;
  title: string | null;
  /** Nom local affiché pour les 1-on-1 (jamais l'empreinte). */
  displayName: string | null;
  createdAt: number;
  /** Seconds after read before local erase; null = off. */
  ephemeralTimerSec: EphemeralTimerSec;
  members: ConversationMember[];
};

export type StoredInvite = {
  token: string;
  kind: ConversationKind;
  conversationId: string;
  status: InviteStatus;
  /** Compact JSON payload used to rebuild QR / URL. */
  payloadJson: string;
  createdAt: number;
  /** Optional expiry (ms). Null = no expiry in Phase 3. */
  expiresAt: number | null;
  /** Outbound = we created it; inbound = we accepted a scan. */
  direction: 'outbound' | 'inbound';
};

/** Local copy of a peer's Sender Key chain (Signal-style). */
export type SenderKeyRecord = {
  conversationId: string;
  /** Owner of this chain (network fingerprint). */
  ownerFingerprint: string;
  /** Current chain key (32 bytes hex). Never log. */
  chainKeyHex: string;
  messageNumber: number;
  updatedAt: number;
};

export type PublicIdentityBundle = {
  fingerprint: string;
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
};
