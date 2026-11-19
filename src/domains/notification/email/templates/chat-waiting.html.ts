import { PLATFORM_BRAND, esc, mailto, renderEmail, tel } from '../layout';

export interface ChatWaitingTemplateData {
  storeName: string;
  /** The sales agent's name, as the store set it ("Temi"). */
  agentName: string;
  /** The customer's first name, or null for a guest. */
  customerName: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  /** Why the agent passed it on, in plain words. */
  reason: string;
  waitingMinutes: number;
  /** The last few messages, oldest first. */
  messages: { from: string; text: string }[];
  chatUrl: string;
}

/**
 * To the store's email list when a chat the sales agent passed to the
 * team has waited a few minutes with no reply.
 */
export const chatWaitingHtml = (d: ChatWaitingTemplateData): string => {
  const who = d.customerName || 'A visitor';
  const minutes = `${d.waitingMinutes} minute${d.waitingMinutes === 1 ? '' : 's'}`;
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: `${who} is waiting in Chats`,
    preheader: `${d.reason} Waiting ${minutes}.`,
    eyebrow: d.storeName,
    headline: `${who} is waiting for a reply`,
    intro: `${esc(d.agentName)} passed this chat to you ${minutes} ago, and nobody has replied yet. ${esc(d.reason)}`,
    blocks: [
      d.messages.length > 0 && {
        type: 'quote',
        html: d.messages
          .map((m) => `<strong>${esc(m.from)}:</strong> ${esc(m.text)}`)
          .join('<br><br>'),
      },
      (d.customerName || d.contactEmail || d.contactPhone) && {
        type: 'facts',
        rows: [
          d.customerName && { label: 'Name', value: esc(d.customerName) },
          d.contactEmail && { label: 'Email', value: mailto(d.contactEmail) },
          d.contactPhone && { label: 'Phone', value: tel(d.contactPhone) },
        ],
      },
      { type: 'button', label: 'Reply in Chats', href: d.chatUrl },
      {
        type: 'note',
        html: 'They’re waiting in the chat on your website, so reply from Chats and they’ll see it there.',
      },
    ],
    footerNote: `You’re getting this because you’re on ${esc(d.storeName)}’s email list. Each person can turn Chats emails off in Profile → Notifications.`,
  });
};
