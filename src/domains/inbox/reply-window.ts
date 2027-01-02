import type { Conversation } from './conversations.service';

/**
 * Meta lets a business reply on Instagram for 24 hours after the customer's
 * last message. The website chat has no such limit.
 */
export const INSTAGRAM_WINDOW_MS = 24 * 60 * 60 * 1000;

type Chat = Pick<Conversation, 'channel' | 'lastInboundAt'>;

/** When replying closes, or null when it never does. */
export function replyClosesAt(chat: Chat): Date | null {
  if (chat.channel !== 'instagram') return null;
  // A chat the shop started itself: nothing to reply to yet.
  if (!chat.lastInboundAt) return new Date(0);
  return new Date(chat.lastInboundAt.getTime() + INSTAGRAM_WINDOW_MS);
}

export function canReply(chat: Chat, now = new Date()): boolean {
  const closes = replyClosesAt(chat);
  return !closes || now < closes;
}
