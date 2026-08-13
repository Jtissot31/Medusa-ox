export type {
  FriendControlPayload,
  FriendRecord,
  FriendRelationStatus,
} from './types';
export { FRIEND_CONTROL_PREFIX } from './types';
export {
  encodeFriendControl,
  friendControlDisplayLabel,
  isFriendControlMessage,
  parseFriendControl,
} from './controlMessage';
export {
  getCachedFriendStatus,
  getFriendRecord,
  getFriendStatus,
  isAcceptedFriend,
  listAcceptedFriendFingerprints,
  loadFriends,
  setFriendStatus,
  subscribeFriends,
  warmFriends,
} from './store';
export { applyInboundFriendControl, syncIncomingFriendsToContactRequests } from './inbound';
export {
  acceptFriendRequest,
  refuseFriendRequest,
  sendFriendRequest,
} from './service';

/** Alias contact handshake — unified with friend gating (accepted = can DM/call). */
export {
  acceptPendingContactRequest,
  ignorePendingContactRequest,
  sendContactRequestByAlias,
} from '../services/contactService';
