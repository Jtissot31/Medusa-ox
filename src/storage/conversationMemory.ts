/**
 * In-memory conversation vault for Expo Go (SQLCipher unavailable).
 * Session-scoped — cleared when the JS runtime reloads.
 */
import type {
  Conversation,
  ConversationMember,
  SenderKeyRecord,
  StoredInvite,
} from '../conversations/types';

type MemoryState = {
  conversations: Map<string, Conversation>;
  invites: Map<string, StoredInvite>;
  senderKeys: Map<string, SenderKeyRecord>;
};

function keyOf(conversationId: string, fingerprint: string): string {
  return `${conversationId}|${fingerprint}`;
}

const state: MemoryState = {
  conversations: new Map(),
  invites: new Map(),
  senderKeys: new Map(),
};

export const memoryConversationStore = {
  listConversations(): Conversation[] {
    return Array.from(state.conversations.values()).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  },

  getConversation(id: string): Conversation | null {
    return state.conversations.get(id) ?? null;
  },

  upsertConversation(conversation: Conversation): void {
    state.conversations.set(conversation.id, {
      ...conversation,
      members: conversation.members.map((m) => ({ ...m })),
    });
  },

  setMembers(conversationId: string, members: ConversationMember[]): void {
    const existing = state.conversations.get(conversationId);
    if (!existing) {
      return;
    }
    state.conversations.set(conversationId, {
      ...existing,
      members: members.map((m) => ({ ...m })),
    });
  },

  addMember(conversationId: string, member: ConversationMember): void {
    const existing = state.conversations.get(conversationId);
    if (!existing) {
      return;
    }
    const others = existing.members.filter((m) => m.fingerprint !== member.fingerprint);
    state.conversations.set(conversationId, {
      ...existing,
      members: [...others, { ...member }],
    });
  },

  listInvites(): StoredInvite[] {
    return Array.from(state.invites.values()).sort((a, b) => b.createdAt - a.createdAt);
  },

  getInvite(token: string): StoredInvite | null {
    return state.invites.get(token) ?? null;
  },

  upsertInvite(invite: StoredInvite): void {
    state.invites.set(invite.token, { ...invite });
  },

  getSenderKey(
    conversationId: string,
    ownerFingerprint: string,
  ): SenderKeyRecord | null {
    return state.senderKeys.get(keyOf(conversationId, ownerFingerprint)) ?? null;
  },

  listSenderKeys(conversationId: string): SenderKeyRecord[] {
    return Array.from(state.senderKeys.values()).filter(
      (row) => row.conversationId === conversationId,
    );
  },

  upsertSenderKey(record: SenderKeyRecord): void {
    state.senderKeys.set(keyOf(record.conversationId, record.ownerFingerprint), {
      ...record,
    });
  },

  clearAll(): void {
    state.conversations.clear();
    state.invites.clear();
    state.senderKeys.clear();
  },
};
