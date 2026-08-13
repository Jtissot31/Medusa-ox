/**
 * Send / accept / refuse friend requests over existing DM envelopes.
 */
import type { IdentityKeypair } from '../crypto/keygen';
import { fingerprintsEqual } from '../crypto/fingerprint';
import { getConversationRepository } from '../conversations';
import {
  ensureRelaySubscribed,
  sendConversationMessage,
} from '../network/messaging';

import { encodeFriendControl } from './controlMessage';
import { getFriendStatus, setFriendStatus } from './store';

async function requireDmPeer(
  conversationId: string,
  myFingerprint: string,
): Promise<{ peerFingerprint: string }> {
  const repo = getConversationRepository();
  const conversation = await repo.getConversation(conversationId);
  if (!conversation || conversation.kind !== 'dm') {
    throw new Error('Discussion 1-on-1 introuvable.');
  }
  const peer = conversation.members.find(
    (m) => !fingerprintsEqual(m.fingerprint, myFingerprint),
  );
  if (!peer) {
    throw new Error('Aucun correspondant — finalisez l’échange de clés.');
  }
  return { peerFingerprint: peer.fingerprint };
}

export async function sendFriendRequest(
  identity: IdentityKeypair,
  conversationId: string,
): Promise<void> {
  const { peerFingerprint } = await requireDmPeer(
    conversationId,
    identity.fingerprint,
  );
  const current = await getFriendStatus(peerFingerprint);
  if (current === 'friends') {
    return;
  }
  if (current === 'incoming') {
    await acceptFriendRequest(identity, conversationId);
    return;
  }

  // Send (or re-send if already outgoing) so a peer who was offline / missed
  // the first onion delivery still gets the request after reconnect.
  await ensureRelaySubscribed(identity);
  await sendConversationMessage(
    identity,
    conversationId,
    encodeFriendControl({ t: 'request' }),
  );
  await setFriendStatus(peerFingerprint, conversationId, 'outgoing');
}

export async function acceptFriendRequest(
  identity: IdentityKeypair,
  conversationId: string,
): Promise<void> {
  const { peerFingerprint } = await requireDmPeer(
    conversationId,
    identity.fingerprint,
  );
  await ensureRelaySubscribed(identity);
  await sendConversationMessage(
    identity,
    conversationId,
    encodeFriendControl({ t: 'accept' }),
  );
  await setFriendStatus(peerFingerprint, conversationId, 'friends');
}

/**
 * Refuse / ignore — local status only.
 * No network confirmation (mandatory silent refuse for contact handshake).
 */
export async function refuseFriendRequest(
  identity: IdentityKeypair,
  conversationId: string,
): Promise<void> {
  const { peerFingerprint } = await requireDmPeer(
    conversationId,
    identity.fingerprint,
  );
  void identity;
  await setFriendStatus(peerFingerprint, conversationId, 'refused');
}
