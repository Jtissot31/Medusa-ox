import type * as SQLite from 'expo-sqlite';

import { migrateConversationSchema } from '../storage/conversationSchema';
import { memoryConversationStore } from '../storage/conversationMemory';

import type {
  Conversation,
  ConversationKind,
  ConversationMember,
  EphemeralTimerSec,
  InviteStatus,
  MemberRole,
  SenderKeyRecord,
  StoredInvite,
} from './types';

export type VaultBackend = 'sqlcipher' | 'memory';

export type ConversationRepository = {
  backend: VaultBackend;
  listConversations(): Promise<Conversation[]>;
  getConversation(id: string): Promise<Conversation | null>;
  upsertConversation(conversation: Conversation): Promise<void>;
  addMember(conversationId: string, member: ConversationMember): Promise<void>;
  setEphemeralTimer(
    conversationId: string,
    timerSec: EphemeralTimerSec,
  ): Promise<void>;
  setDisplayName(conversationId: string, displayName: string): Promise<void>;
  listInvites(): Promise<StoredInvite[]>;
  getInvite(token: string): Promise<StoredInvite | null>;
  upsertInvite(invite: StoredInvite): Promise<void>;
  setInviteStatus(token: string, status: InviteStatus): Promise<void>;
  getSenderKey(
    conversationId: string,
    ownerFingerprint: string,
  ): Promise<SenderKeyRecord | null>;
  listSenderKeys(conversationId: string): Promise<SenderKeyRecord[]>;
  upsertSenderKey(record: SenderKeyRecord): Promise<void>;
};

let activeRepo: ConversationRepository | null = null;

/** Retourne le dépôt actif ; bascule silencieusement en mémoire si SQLCipher indisponible. */
export function getConversationRepository(): ConversationRepository {
  if (!activeRepo) {
    activeRepo = createMemoryRepo();
  }
  return activeRepo;
}

/** Init SQLCipher-backed repo (native build). */
export async function initSqlConversationRepository(
  db: SQLite.SQLiteDatabase,
): Promise<ConversationRepository> {
  await migrateConversationSchema(db);
  activeRepo = createSqlRepo(db);
  return activeRepo;
}

/** Init in-memory repo (Expo Go degrade). */
export function initMemoryConversationRepository(): ConversationRepository {
  activeRepo = createMemoryRepo();
  return activeRepo;
}

function createMemoryRepo(): ConversationRepository {
  return {
    backend: 'memory',
    async listConversations() {
      return memoryConversationStore.listConversations();
    },
    async getConversation(id) {
      return memoryConversationStore.getConversation(id);
    },
    async upsertConversation(conversation) {
      memoryConversationStore.upsertConversation(conversation);
    },
    async addMember(conversationId, member) {
      memoryConversationStore.addMember(conversationId, member);
    },
    async setEphemeralTimer(conversationId, timerSec) {
      const existing = memoryConversationStore.getConversation(conversationId);
      if (!existing) {
        return;
      }
      memoryConversationStore.upsertConversation({
        ...existing,
        ephemeralTimerSec: timerSec,
      });
    },
    async setDisplayName(conversationId, displayName) {
      const existing = memoryConversationStore.getConversation(conversationId);
      if (!existing) {
        return;
      }
      memoryConversationStore.upsertConversation({
        ...existing,
        displayName,
      });
    },
    async listInvites() {
      return memoryConversationStore.listInvites();
    },
    async getInvite(token) {
      return memoryConversationStore.getInvite(token);
    },
    async upsertInvite(invite) {
      memoryConversationStore.upsertInvite(invite);
    },
    async setInviteStatus(token, status) {
      const invite = memoryConversationStore.getInvite(token);
      if (!invite) {
        return;
      }
      memoryConversationStore.upsertInvite({ ...invite, status });
    },
    async getSenderKey(conversationId, ownerFingerprint) {
      return memoryConversationStore.getSenderKey(conversationId, ownerFingerprint);
    },
    async listSenderKeys(conversationId) {
      return memoryConversationStore.listSenderKeys(conversationId);
    },
    async upsertSenderKey(record) {
      memoryConversationStore.upsertSenderKey(record);
    },
  };
}

function createSqlRepo(db: SQLite.SQLiteDatabase): ConversationRepository {
  return {
    backend: 'sqlcipher',
    async listConversations() {
      const rows = await db.getAllAsync<{
        id: string;
        kind: ConversationKind;
        title: string | null;
        display_name: string | null;
        created_at: number;
        ephemeral_timer_sec: number | null;
      }>('SELECT * FROM ox_conversations ORDER BY created_at DESC');
      const out: Conversation[] = [];
      for (const row of rows) {
        const members = await loadMembers(db, row.id);
        out.push({
          id: row.id,
          kind: row.kind,
          title: row.title,
          displayName: row.display_name,
          createdAt: row.created_at,
          ephemeralTimerSec: row.ephemeral_timer_sec,
          members,
        });
      }
      return out;
    },

    async getConversation(id) {
      const row = await db.getFirstAsync<{
        id: string;
        kind: ConversationKind;
        title: string | null;
        display_name: string | null;
        created_at: number;
        ephemeral_timer_sec: number | null;
      }>('SELECT * FROM ox_conversations WHERE id = ?', [id]);
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        displayName: row.display_name,
        createdAt: row.created_at,
        ephemeralTimerSec: row.ephemeral_timer_sec,
        members: await loadMembers(db, id),
      };
    },

    async upsertConversation(conversation) {
      await db.runAsync(
        `INSERT INTO ox_conversations (id, kind, title, display_name, created_at, ephemeral_timer_sec)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           title = excluded.title,
           display_name = COALESCE(excluded.display_name, ox_conversations.display_name),
           ephemeral_timer_sec = excluded.ephemeral_timer_sec`,
        [
          conversation.id,
          conversation.kind,
          conversation.title,
          conversation.displayName,
          conversation.createdAt,
          conversation.ephemeralTimerSec,
        ],
      );
      for (const member of conversation.members) {
        await upsertMemberSql(db, conversation.id, member);
      }
    },

    async addMember(conversationId, member) {
      await upsertMemberSql(db, conversationId, member);
    },

    async setEphemeralTimer(conversationId, timerSec) {
      await db.runAsync(
        'UPDATE ox_conversations SET ephemeral_timer_sec = ? WHERE id = ?',
        [timerSec, conversationId],
      );
    },

    async setDisplayName(conversationId, displayName) {
      await db.runAsync('UPDATE ox_conversations SET display_name = ? WHERE id = ?', [
        displayName,
        conversationId,
      ]);
    },

    async listInvites() {
      const rows = await db.getAllAsync<{
        token: string;
        kind: ConversationKind;
        conversation_id: string;
        status: InviteStatus;
        payload_json: string;
        created_at: number;
        expires_at: number | null;
        direction: 'outbound' | 'inbound';
      }>('SELECT * FROM ox_invites ORDER BY created_at DESC');
      return rows.map((row) => ({
        token: row.token,
        kind: row.kind,
        conversationId: row.conversation_id,
        status: row.status,
        payloadJson: row.payload_json,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        direction: row.direction,
      }));
    },

    async getInvite(token) {
      const row = await db.getFirstAsync<{
        token: string;
        kind: ConversationKind;
        conversation_id: string;
        status: InviteStatus;
        payload_json: string;
        created_at: number;
        expires_at: number | null;
        direction: 'outbound' | 'inbound';
      }>('SELECT * FROM ox_invites WHERE token = ?', [token]);
      if (!row) {
        return null;
      }
      return {
        token: row.token,
        kind: row.kind,
        conversationId: row.conversation_id,
        status: row.status,
        payloadJson: row.payload_json,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        direction: row.direction,
      };
    },

    async upsertInvite(invite) {
      await db.runAsync(
        `INSERT INTO ox_invites
          (token, kind, conversation_id, status, payload_json, created_at, expires_at, direction)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           status = excluded.status,
           payload_json = excluded.payload_json,
           expires_at = excluded.expires_at`,
        [
          invite.token,
          invite.kind,
          invite.conversationId,
          invite.status,
          invite.payloadJson,
          invite.createdAt,
          invite.expiresAt,
          invite.direction,
        ],
      );
    },

    async setInviteStatus(token, status) {
      await db.runAsync('UPDATE ox_invites SET status = ? WHERE token = ?', [
        status,
        token,
      ]);
    },

    async getSenderKey(conversationId, ownerFingerprint) {
      const row = await db.getFirstAsync<{
        conversation_id: string;
        owner_fingerprint: string;
        chain_key_hex: string;
        message_number: number;
        updated_at: number;
      }>(
        'SELECT * FROM ox_sender_keys WHERE conversation_id = ? AND owner_fingerprint = ?',
        [conversationId, ownerFingerprint],
      );
      if (!row) {
        return null;
      }
      return {
        conversationId: row.conversation_id,
        ownerFingerprint: row.owner_fingerprint,
        chainKeyHex: row.chain_key_hex,
        messageNumber: row.message_number,
        updatedAt: row.updated_at,
      };
    },

    async listSenderKeys(conversationId) {
      const rows = await db.getAllAsync<{
        conversation_id: string;
        owner_fingerprint: string;
        chain_key_hex: string;
        message_number: number;
        updated_at: number;
      }>('SELECT * FROM ox_sender_keys WHERE conversation_id = ?', [conversationId]);
      return rows.map((row) => ({
        conversationId: row.conversation_id,
        ownerFingerprint: row.owner_fingerprint,
        chainKeyHex: row.chain_key_hex,
        messageNumber: row.message_number,
        updatedAt: row.updated_at,
      }));
    },

    async upsertSenderKey(record) {
      await db.runAsync(
        `INSERT INTO ox_sender_keys
          (conversation_id, owner_fingerprint, chain_key_hex, message_number, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, owner_fingerprint) DO UPDATE SET
           chain_key_hex = excluded.chain_key_hex,
           message_number = excluded.message_number,
           updated_at = excluded.updated_at`,
        [
          record.conversationId,
          record.ownerFingerprint,
          record.chainKeyHex,
          record.messageNumber,
          record.updatedAt,
        ],
      );
    },
  };
}

async function loadMembers(
  db: SQLite.SQLiteDatabase,
  conversationId: string,
): Promise<ConversationMember[]> {
  const rows = await db.getAllAsync<{
    fingerprint: string;
    ed25519_pk: string;
    x25519_pk: string;
    role: MemberRole;
  }>('SELECT * FROM ox_members WHERE conversation_id = ?', [conversationId]);
  return rows.map((row) => ({
    fingerprint: row.fingerprint,
    ed25519PublicKeyHex: row.ed25519_pk,
    x25519PublicKeyHex: row.x25519_pk,
    role: row.role,
  }));
}

async function upsertMemberSql(
  db: SQLite.SQLiteDatabase,
  conversationId: string,
  member: ConversationMember,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO ox_members
      (conversation_id, fingerprint, ed25519_pk, x25519_pk, role)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(conversation_id, fingerprint) DO UPDATE SET
       ed25519_pk = excluded.ed25519_pk,
       x25519_pk = excluded.x25519_pk,
       role = excluded.role`,
    [
      conversationId,
      member.fingerprint,
      member.ed25519PublicKeyHex,
      member.x25519PublicKeyHex,
      member.role,
    ],
  );
}
