import type { ConversationMessage } from './conversations.service';
import { wasUnsent } from './attachments';

type Message = Pick<
  ConversationMessage,
  'author' | 'direction' | 'body' | 'agentLogId' | 'attachments'
>;

/**
 * What the customer has said that nobody has answered, oldest first.
 *
 * The agent takes a few seconds to write a reply, and answers only what it
 * had read by then. Those messages carry the turn that answered them
 * (`agentLogId`), so one that came in while it was writing, and so sits
 * before the reply, still counts as unanswered. Any other reply answers
 * everything before it: the team's, the agent passing the chat on, and the
 * agent's from before its messages were marked.
 *
 * `messages` is the end of the chat, oldest first.
 */
export function unanswered<T extends Message>(messages: T[]): T[] {
  const turns = new Set(
    messages.filter((m) => m.author === 'customer').map((m) => m.agentLogId),
  );
  const answersAll = (m: T) =>
    m.direction === 'out' &&
    !(m.author === 'agent' && m.agentLogId && turns.has(m.agentLogId));
  return messages
    .slice(messages.map(answersAll).lastIndexOf(true) + 1)
    .filter((m) => m.author === 'customer' && !m.agentLogId && !wasUnsent(m));
}
