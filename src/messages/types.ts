export type MessageDirection = 'inbound' | 'outbound';

/** Outbound relay delivery state (Telegram-style ticks). */
export type DeliveryStatus = 'pending' | 'sent' | 'delivered';

export type ChatMessage = {
  id: string;
  conversationId: string;
  senderFingerprint: string;
  /** Local plaintext only — never sent to relays. */
  body: string;
  createdAt: number;
  direction: MessageDirection;
  /** When the user opened / read the message (starts ephemeral clock). */
  readAt: number | null;
  /** Absolute timestamp when local copy must be wiped. */
  eraseAt: number | null;
  /** Outbound only — null for inbound messages. */
  deliveryStatus: DeliveryStatus | null;
};
