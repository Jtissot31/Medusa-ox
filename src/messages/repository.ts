/**
 * Local message history.
 *
 * Native (prebuild): `backend: 'sqlcipher'` via `initSqlMessageRepository(db)` after
 * `openEncryptedDb()` / PRAGMA key — see `src/storage/sqlcipher.ts`.
 * Web / Expo Go: `backend: 'memory'` only (SQLCipher refused — no plaintext SQLite file).
 *
 * Bodies are stored as DB TEXT / Map strings for UX; never write message body to
 * temp logs or FileSystem caches from this layer.
 */
import type * as SQLite from 'expo-sqlite';

import { migrateMessageSchema } from '../storage/messageSchema';

import { memoryMessageStore } from './memory';
import type { ChatMessage, DeliveryStatus, MessageDirection } from './types';

export type MessageRepository = {
  backend: 'sqlcipher' | 'memory';
  listMessages(conversationId: string): Promise<ChatMessage[]>;
  insertMessage(message: ChatMessage): Promise<ChatMessage>;
  markRead(
    messageId: string,
    readAt: number,
    eraseAt: number | null,
  ): Promise<ChatMessage | null>;
  markDeliveryStatus(
    messageId: string,
    deliveryStatus: DeliveryStatus,
  ): Promise<ChatMessage | null>;
  deleteMessage(messageId: string): Promise<void>;
  purgeExpired(now?: number): Promise<number>;
};

let active: MessageRepository | null = null;

/** Retourne le dépôt actif ; bascule silencieusement en mémoire si SQLCipher indisponible. */
export function getMessageRepository(): MessageRepository {
  if (!active) {
    active = createMemoryRepo();
  }
  return active;
}

export async function initSqlMessageRepository(
  db: SQLite.SQLiteDatabase,
): Promise<MessageRepository> {
  await migrateMessageSchema(db);
  active = createSqlRepo(db);
  return active;
}

export function initMemoryMessageRepository(): MessageRepository {
  active = createMemoryRepo();
  return active;
}

function createMemoryRepo(): MessageRepository {
  return {
    backend: 'memory',
    async listMessages(conversationId) {
      return memoryMessageStore.listByConversation(conversationId);
    },
    async insertMessage(message) {
      memoryMessageStore.upsert(message);
      return message;
    },
    async markRead(messageId, readAt, eraseAt) {
      const existing = memoryMessageStore.get(messageId);
      if (!existing) {
        return null;
      }
      const next = { ...existing, readAt, eraseAt };
      memoryMessageStore.upsert(next);
      return next;
    },
    async markDeliveryStatus(messageId, deliveryStatus) {
      const existing = memoryMessageStore.get(messageId);
      if (!existing) {
        return null;
      }
      const next = { ...existing, deliveryStatus };
      memoryMessageStore.upsert(next);
      return next;
    },
    async deleteMessage(messageId) {
      memoryMessageStore.delete(messageId);
    },
    async purgeExpired(now = Date.now()) {
      return memoryMessageStore.deleteExpired(now);
    },
  };
}

function createSqlRepo(db: SQLite.SQLiteDatabase): MessageRepository {
  return {
    backend: 'sqlcipher',
    async listMessages(conversationId) {
      const rows = await db.getAllAsync<{
        id: string;
        conversation_id: string;
        sender_fingerprint: string;
        body: string;
        created_at: number;
        direction: MessageDirection;
        read_at: number | null;
        erase_at: number | null;
        delivery_status: DeliveryStatus | null;
      }>(
        'SELECT * FROM ox_messages WHERE conversation_id = ? ORDER BY created_at ASC',
        [conversationId],
      );
      return rows.map(rowToMessage);
    },
    async insertMessage(message) {
      await db.runAsync(
        `INSERT OR REPLACE INTO ox_messages
          (id, conversation_id, sender_fingerprint, body, created_at, direction, read_at, erase_at, delivery_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          message.id,
          message.conversationId,
          message.senderFingerprint,
          message.body,
          message.createdAt,
          message.direction,
          message.readAt,
          message.eraseAt,
          message.deliveryStatus,
        ],
      );
      return message;
    },
    async markRead(messageId, readAt, eraseAt) {
      await db.runAsync(
        'UPDATE ox_messages SET read_at = ?, erase_at = ? WHERE id = ?',
        [readAt, eraseAt, messageId],
      );
      const row = await db.getFirstAsync<{
        id: string;
        conversation_id: string;
        sender_fingerprint: string;
        body: string;
        created_at: number;
        direction: MessageDirection;
        read_at: number | null;
        erase_at: number | null;
        delivery_status: DeliveryStatus | null;
      }>('SELECT * FROM ox_messages WHERE id = ?', [messageId]);
      return row ? rowToMessage(row) : null;
    },
    async markDeliveryStatus(messageId, deliveryStatus) {
      await db.runAsync(
        'UPDATE ox_messages SET delivery_status = ? WHERE id = ?',
        [deliveryStatus, messageId],
      );
      const row = await db.getFirstAsync<{
        id: string;
        conversation_id: string;
        sender_fingerprint: string;
        body: string;
        created_at: number;
        direction: MessageDirection;
        read_at: number | null;
        erase_at: number | null;
        delivery_status: DeliveryStatus | null;
      }>('SELECT * FROM ox_messages WHERE id = ?', [messageId]);
      return row ? rowToMessage(row) : null;
    },
    async deleteMessage(messageId) {
      await db.runAsync('DELETE FROM ox_messages WHERE id = ?', [messageId]);
    },
    async purgeExpired(now = Date.now()) {
      const result = await db.runAsync(
        'DELETE FROM ox_messages WHERE erase_at IS NOT NULL AND erase_at <= ?',
        [now],
      );
      return result.changes;
    },
  };
}

function rowToMessage(row: {
  id: string;
  conversation_id: string;
  sender_fingerprint: string;
  body: string;
  created_at: number;
  direction: MessageDirection;
  read_at: number | null;
  erase_at: number | null;
  delivery_status: DeliveryStatus | null;
}): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderFingerprint: row.sender_fingerprint,
    body: row.body,
    createdAt: row.created_at,
    direction: row.direction,
    readAt: row.read_at,
    eraseAt: row.erase_at,
    deliveryStatus: row.delivery_status,
  };
}
