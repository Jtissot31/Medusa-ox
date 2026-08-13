/**
 * Client-side ephemeral erase: N seconds after read, wipe local SQLite/memory copy.
 */
import { getConversationRepository } from '../conversations';

import { getMessageRepository } from './repository';
import type { ChatMessage } from './types';

let purgeTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

export function onEphemeralTick(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const l of listeners) {
    l();
  }
}

/** Start background purge loop (idempotent). */
export function startEphemeralJanitor(intervalMs = 1000): void {
  if (purgeTimer) {
    return;
  }
  purgeTimer = setInterval(() => {
    void purgeExpiredMessages();
  }, intervalMs);
}

export function stopEphemeralJanitor(): void {
  if (purgeTimer) {
    clearInterval(purgeTimer);
    purgeTimer = null;
  }
}

export async function purgeExpiredMessages(): Promise<number> {
  const repo = getMessageRepository();
  if (!repo) {
    return 0;
  }
  const n = await repo.purgeExpired(Date.now());
  if (n > 0) {
    notify();
  }
  return n;
}

/**
 * Mark inbound messages as read and schedule erase_at from conversation timer.
 */
export async function markConversationMessagesRead(
  conversationId: string,
): Promise<void> {
  const convRepo = getConversationRepository();
  const msgRepo = getMessageRepository();
  if (!convRepo || !msgRepo) {
    return;
  }
  const conversation = await convRepo.getConversation(conversationId);
  if (!conversation) {
    return;
  }
  const timerSec = conversation.ephemeralTimerSec;
  const messages = await msgRepo.listMessages(conversationId);
  const now = Date.now();
  let changed = false;

  for (const msg of messages) {
    if (msg.direction !== 'inbound' || msg.readAt != null) {
      continue;
    }
    const eraseAt =
      timerSec == null || timerSec <= 0 ? null : now + timerSec * 1000;
    await msgRepo.markRead(msg.id, now, eraseAt);
    changed = true;
  }

  if (changed) {
    notify();
  }
}

/** Remaining seconds until erase (null if no timer). */
export function secondsUntilErase(message: ChatMessage, now = Date.now()): number | null {
  if (message.eraseAt == null) {
    return null;
  }
  return Math.max(0, Math.ceil((message.eraseAt - now) / 1000));
}

/** Apply / change per-channel ephemeral timer (seconds, or null = off). */
export async function setConversationEphemeralTimer(
  conversationId: string,
  timerSec: number | null,
): Promise<void> {
  const convRepo = getConversationRepository();
  if (!convRepo) {
    return;
  }
  await convRepo.setEphemeralTimer(conversationId, timerSec);
}
