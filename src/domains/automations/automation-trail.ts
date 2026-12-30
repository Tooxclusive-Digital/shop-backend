import { money } from './automation-messages';
import type { QueueItem } from './automation-queue.service';
import type { Channel } from './automation-rules';

export type TrailStep = { at: string | null; text: string };

const DAY_MS = 24 * 60 * 60 * 1000;

const days = (since: Date, now: Date) => {
  const n = Math.max(1, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
  return `${n} ${n === 1 ? 'day' : 'days'}`;
};

/**
 * What it saw that put this in front of someone, oldest first, so the
 * person can check it before they act. A step with no date is now.
 */
export function trailFor(
  item: QueueItem,
  channel: Channel | null,
  now: Date = new Date(),
): TrailStep[] {
  const steps: TrailStep[] = [];
  const on = (at: string | Date, text: string) =>
    steps.push({ at: new Date(at).toISOString(), text });
  const say = (text: string) => steps.push({ at: null, text });
  const waited = days(item.since, now);
  const amount = item.amountMinor
    ? money(item.amountMinor, item.currency)
    : null;

  switch (item.rule) {
    case 'quote': {
      const contact = item.data.contactAt as string | null;
      const sent = item.data.sentAt as string;
      on(
        sent,
        amount ? `The quote for ${amount} went out` : 'The quote went out',
      );
      if (contact && contact > sent) on(contact, 'Someone was last in touch');
      say(
        item.step === 'second'
          ? 'Still no answer after the first reminder'
          : `No answer after ${waited}`,
      );
      break;
    }
    case 'reply':
      on(item.since, 'They asked on your website');
      say(`Nobody has answered after ${waited}`);
      break;
    case 'invoice':
      if (item.data.issuedAt) {
        on(item.data.issuedAt as string, `Invoice ${item.item} was issued`);
      }
      on(item.since, 'It was due');
      say(`${amount} still not paid, ${waited} late`);
      break;
    case 'after':
      on(item.since, 'Their order reached them');
      say(
        item.step === 'check'
          ? `${waited} on, time to check in`
          : `${waited} on, nobody has thanked them`,
      );
      break;
    case 'quiet':
      on(item.since, 'The last thing anyone logged');
      say(`Nothing logged for ${waited}`);
      break;
    case 'stock':
      say('Worked out from the last 30 days of sales');
      break;
  }

  if (item.failed) {
    say('The email didn’t go, so check their address');
  } else if (channel === 'whatsapp' && !item.email && item.rule !== 'stock') {
    say('No email address, so it has to be a WhatsApp');
  } else if (!channel && item.rule !== 'quiet' && item.rule !== 'orders') {
    say('No phone number or email address');
  }
  return steps;
}
