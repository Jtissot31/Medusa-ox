/**
 * Store-and-forward of sealed envelopes only (no plaintext).
 */

export type StoredSealedBlob = {
  id: string;
  recipientFingerprint: string;
  /** Opaque sealed message envelope JSON (end-to-end). */
  sealedEnvelopeJson: string;
  receivedAt: number;
};

const mailboxes = new Map<string, StoredSealedBlob[]>();
const MAX_PER_RECIPIENT = 200;

export function enqueueSealed(
  recipientFingerprint: string,
  sealedEnvelopeJson: string,
): StoredSealedBlob {
  const blob: StoredSealedBlob = {
    id: `blob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    recipientFingerprint,
    sealedEnvelopeJson,
    receivedAt: Date.now(),
  };
  const list = mailboxes.get(recipientFingerprint) ?? [];
  list.push(blob);
  while (list.length > MAX_PER_RECIPIENT) {
    list.shift();
  }
  mailboxes.set(recipientFingerprint, list);
  return blob;
}

export function drainMailbox(recipientFingerprint: string): StoredSealedBlob[] {
  const list = mailboxes.get(recipientFingerprint) ?? [];
  mailboxes.set(recipientFingerprint, []);
  return list;
}

export function peekMailboxCount(recipientFingerprint: string): number {
  return mailboxes.get(recipientFingerprint)?.length ?? 0;
}
