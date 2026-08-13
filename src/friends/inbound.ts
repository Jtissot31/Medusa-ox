/**
 * Apply inbound friend control bodies (no send path — avoids import cycles).
 *
 * QR / DM friend requests are also mirrored into the alias "Demandes reçues"
 * list so the peer can accept from AddContactScreen (chat list hides non-friends).
 */
import { parseFriendControl } from './controlMessage';
import { getFriendStatus, loadFriends, setFriendStatus } from './store';
import type { FriendRelationStatus } from './types';
import { fingerprintsEqual } from '../crypto/fingerprint';
import type { EnvelopeSenderPublicKeys } from '../network/types';

/**
 * Apply an inbound friend control body. Returns true if handled.
 * Prefer passing `senderPublicKeys` from the sealed envelope so mirroring
 * does not depend on conversation membership (heal races).
 */
export async function applyInboundFriendControl(
  body: string,
  fromFingerprint: string,
  conversationId: string,
  senderPublicKeys?: EnvelopeSenderPublicKeys | null,
): Promise<boolean> {
  const control = parseFriendControl(body);
  if (!control) {
    return false;
  }

  const current = await getFriendStatus(fromFingerprint);

  if (control.t === 'request') {
    let next: FriendRelationStatus = 'incoming';
    if (current === 'outgoing' || current === 'friends') {
      next = 'friends';
    }
    await setFriendStatus(fromFingerprint, conversationId, next);
    if (next === 'incoming') {
      await mirrorIncomingFriendRequest(
        fromFingerprint,
        conversationId,
        senderPublicKeys ?? null,
      );
    }
    return true;
  }

  if (control.t === 'accept') {
    await setFriendStatus(fromFingerprint, conversationId, 'friends');
    return true;
  }

  await setFriendStatus(fromFingerprint, conversationId, 'refused');
  return true;
}

/** Surface QR friend requests in AddContactScreen pending list. */
async function mirrorIncomingFriendRequest(
  fromFingerprint: string,
  conversationId: string,
  senderPublicKeys: EnvelopeSenderPublicKeys | null,
): Promise<void> {
  const { getConversationRepository } = await import('../conversations');
  const { funnyNameForFingerprint } = await import(
    '../conversations/displayName'
  );
  const { recordIncomingFriendDmRequest } = await import(
    '../services/contactService'
  );
  const conv = await getConversationRepository().getConversation(
    conversationId,
  );
  const peer = conv?.members.find((m) =>
    fingerprintsEqual(m.fingerprint, fromFingerprint),
  );
  const keys: EnvelopeSenderPublicKeys | null = senderPublicKeys
    ?? (peer
      ? {
          ed25519PublicKeyHex: peer.ed25519PublicKeyHex,
          x25519PublicKeyHex: peer.x25519PublicKeyHex,
        }
      : null);
  if (!keys) {
    if (__DEV__) {
      console.warn(
        '[friends] incoming request mirror skipped — missing peer keys',
        fromFingerprint.slice(0, 18),
      );
    }
    return;
  }
  await recordIncomingFriendDmRequest({
    peerFingerprint: fromFingerprint,
    conversationId,
    peerPublicKeys: keys,
    peerAlias:
      conv?.displayName?.trim() ||
      funnyNameForFingerprint(fromFingerprint),
  });
}

/**
 * Rebuild "Demandes reçues" from local friend graph (status=incoming).
 * Fixes cases where OXFRIEND was applied but UI mirror previously failed.
 */
export async function syncIncomingFriendsToContactRequests(): Promise<number> {
  const friends = await loadFriends();
  let mirrored = 0;
  for (const friend of friends) {
    if (friend.status !== 'incoming') {
      continue;
    }
    try {
      await mirrorIncomingFriendRequest(
        friend.peerFingerprint,
        friend.conversationId,
        null,
      );
      mirrored += 1;
    } catch (e) {
      if (__DEV__) {
        console.warn('[friends] sync mirror failed', e);
      }
    }
  }
  return mirrored;
}
