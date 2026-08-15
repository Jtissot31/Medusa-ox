import { fingerprintsEqual } from '../crypto/fingerprint';

import type { Conversation, ConversationMember } from './types';

function memberKey(fingerprint: string): string {
  return fingerprint.trim().toLowerCase().replace(/^ox:/, '');
}

function hasUsableX25519(member: ConversationMember): boolean {
  return /^[0-9a-f]{64}$/i.test(member.x25519PublicKeyHex.trim());
}

/**
 * Merge membership; later entries win so handshake / envelope keys heal stale rows.
 * Fingerprints that differ only by `ox:` prefix collapse to one member.
 */
export function mergeConversationMembers(
  existing: ConversationMember[],
  incoming: ConversationMember[],
): ConversationMember[] {
  const map = new Map<string, ConversationMember>();
  for (const m of existing) {
    map.set(memberKey(m.fingerprint), m);
  }
  for (const m of incoming) {
    map.set(memberKey(m.fingerprint), m);
  }
  return [...map.values()];
}

/** Members that are not the local identity (`ox:` prefix / case insensitive). */
export function otherMembers(
  conversation: Conversation,
  myFingerprint: string,
): ConversationMember[] {
  const map = new Map<string, ConversationMember>();
  for (const m of conversation.members) {
    if (fingerprintsEqual(m.fingerprint, myFingerprint)) {
      continue;
    }
    const k = memberKey(m.fingerprint);
    const prev = map.get(k);
    if (!prev || (hasUsableX25519(m) && !hasUsableX25519(prev))) {
      map.set(k, m);
    }
  }
  return [...map.values()];
}

export function dmPeerOf(
  conversation: Conversation,
  myFingerprint: string,
): ConversationMember | undefined {
  return otherMembers(conversation, myFingerprint)[0];
}
