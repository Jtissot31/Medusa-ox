/** Local friendship state + E2E control messages over existing DM crypto. */

export type FriendRelationStatus =
  | 'none'
  | 'outgoing'
  | 'incoming'
  | 'friends'
  | 'refused';

export type FriendRecord = {
  peerFingerprint: string;
  conversationId: string;
  status: FriendRelationStatus;
  updatedAt: number;
};

export const FRIEND_CONTROL_PREFIX = 'OXFRIEND:1:';

export type FriendControlPayload =
  | { t: 'request' }
  | { t: 'accept' }
  | { t: 'refuse' };
