/** Phase 4 network / onion protocol types. */

export type RelayRole = 'entry' | 'middle' | 'exit';

export type RelayNodePublic = {
  id: string;
  role: RelayRole;
  x25519PublicKeyHex: string;
  wsUrl: string;
};

export type RelayDirectory = {
  v: 1;
  hops: 3;
  nodes: RelayNodePublic[];
};

export type SealedOnionCell = {
  ephX25519PublicKeyHex: string;
  nonceHex: string;
  ciphertextHex: string;
};

export type OnionPlain = {
  v: 1;
  nextNodeId: string | null;
  recipientFingerprint: string | null;
  payload: string;
};

export type Circuit = {
  entry: RelayNodePublic;
  middle: RelayNodePublic;
  exit: RelayNodePublic;
  builtAt: number;
};

/** Sender public keys bundled with DM envelopes for inbox auto-provisioning. */
export type EnvelopeSenderPublicKeys = {
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
  /** PQ Double Ratchet hybrid X25519 (session), when advertised. */
  pqX25519PublicKeyHex?: string;
  /** PQ Double Ratchet ML-KEM-768 public key, when advertised. */
  mlKemPublicKeyHex?: string;
};

/** PQ Double Ratchet wire attachment on sealed DM envelopes. */
export type PqRatchetEnvelopeWire = {
  protocol: 'pq-double-ratchet-v1';
  wireJson: string;
};

/** End-to-end sealed envelope — relays must not parse beyond opacity. */
export type SealedMessageEnvelope = {
  v: 1;
  conversationId: string;
  senderFingerprint: string;
  kind: 'dm' | 'group' | 'delivery_ack';
  /** AES-GCM ciphertext of UTF-8 plaintext (DM root or Sender Key). */
  ciphertextHex: string;
  nonceHex: string;
  /** Group Sender Key message number (pre-ratchet). */
  messageNumber?: number;
  /** Sender-local message id (chat) or id being acked (delivery_ack). */
  messageId?: string;
  createdAt: number;
  /** Present on DM messages so recipients can decrypt without a prior local conversation. */
  senderPublicKeys?: EnvelopeSenderPublicKeys;
  /**
   * Optional DM session-key epoch (omitted / 0 = legacy shared root).
   * Peers derive the same epoch key from the ECDH DM root; historical epochs
   * stay in the local keyring so prior ciphertext remains decryptable.
   */
  keyEpoch?: number;
  /**
   * Live 1-1 DM body sealed with PQ Double Ratchet.
   * When set, ciphertextHex/nonceHex may be placeholders (`00`).
   */
  pqRatchet?: PqRatchetEnvelopeWire;
  /**
   * Hybrid session_init advertisement (bootstrap / migration / first ratchet msg).
   */
  pqSessionInit?: {
    v: 1;
    kind: 'session_init';
    conversationId: string;
    x25519PublicKeyHex: string;
    mlKemPublicKeyHex: string;
    cipher: 'aes-gcm' | 'xchacha20';
  };
};

export type RelayConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'subscribed'
  | 'error';

export type DeliveryBlob = {
  id: string;
  sealedEnvelopeJson: string;
  receivedAt: number;
};

export type RelayClientEvent =
  | { type: 'state'; state: RelayConnectionState; detail?: string }
  | { type: 'circuit'; circuit: Circuit | null }
  | { type: 'delivery'; blobs: DeliveryBlob[] }
  | { type: 'forward_ack'; hops: string[] }
  | { type: 'pong'; t: number }
  | { type: 'call_signal'; ciphertextHex: string; nonceHex: string }
  | { type: 'relay_migration'; signal: Record<string, unknown> }
  | { type: 'error'; message: string };
