import type { ChatMessage } from './types';

const messages = new Map<string, ChatMessage>();

export const memoryMessageStore = {
  listByConversation(conversationId: string): ChatMessage[] {
    return Array.from(messages.values())
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => a.createdAt - b.createdAt);
  },

  get(id: string): ChatMessage | null {
    return messages.get(id) ?? null;
  },

  upsert(message: ChatMessage): void {
    messages.set(message.id, { ...message });
  },

  delete(id: string): void {
    messages.delete(id);
  },

  deleteExpired(now: number): number {
    let n = 0;
    for (const [id, msg] of messages) {
      if (msg.eraseAt != null && msg.eraseAt <= now) {
        messages.delete(id);
        n += 1;
      }
    }
    return n;
  },

  clearAll(): void {
    messages.clear();
  },
};
