import {
  channelFor,
  goesByItself,
  waitsForPerson,
  type QueueItem,
} from '../automation-queue.service';
import { resolveSetting, type RuleKey } from '../automation-rules';

const now = new Date('2026-12-30T10:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

const item = (rule: RuleKey, over: Partial<QueueItem> = {}): QueueItem => ({
  rule,
  subjectId: 'a',
  step: 'first',
  dedupeKey: `${rule}:a:first`,
  name: 'Adaeze Obi',
  firstName: 'Adaeze',
  item: 'Corner sofa',
  amountMinor: 100,
  currency: 'NGN',
  since: daysAgo(3),
  dealId: 'd',
  ownerId: null,
  ownerName: null,
  email: 'adaeze@example.com',
  phone: '08030000000',
  customerId: null,
  failed: false,
  data: {},
  ...over,
});
const auto = (rule: RuleKey, config = {}) =>
  resolveSetting(rule, { mode: 'auto', config });
const ask = (rule: RuleKey, config = {}) =>
  resolveSetting(rule, { mode: 'ask', config });

describe('who deals with what', () => {
  it('puts everything to a person when it asks first', () => {
    expect(goesByItself(item('quote'), ask('quote'), now)).toBe(false);
    expect(waitsForPerson(item('quote'), ask('quote'))).toBe(true);
  });

  it('emails by itself, and leaves people with no address to a person', () => {
    expect(goesByItself(item('quote'), auto('quote'), now)).toBe(true);
    const bare = item('quote', { email: null });
    expect(goesByItself(bare, auto('quote'), now)).toBe(false);
    expect(waitsForPerson(bare, auto('quote'))).toBe(true);
    expect(waitsForPerson(bare, auto('quote', { noEmail: 'skip' }))).toBe(
      false,
    );
  });

  it('never sends a failed email again by itself', () => {
    const failed = item('invoice', { failed: true });
    expect(goesByItself(failed, auto('invoice'), now)).toBe(false);
    expect(waitsForPerson(failed, auto('invoice'))).toBe(true);
  });

  it('never sends a WhatsApp by itself, nor a first reply weeks late', () => {
    expect(goesByItself(item('reply'), auto('reply'), now)).toBe(false);
    const byEmail = auto('reply', { by: 'email' });
    expect(goesByItself(item('reply'), byEmail, now)).toBe(true);
    expect(
      goesByItself(item('reply', { since: daysAgo(12) }), byEmail, now),
    ).toBe(false);
  });

  it('picks how to get in touch', () => {
    expect(channelFor(item('reply'), ask('reply'))).toBe('whatsapp');
    expect(channelFor(item('reply'), ask('reply', { by: 'email' }))).toBe(
      'email',
    );
    expect(channelFor(item('quote'), ask('quote'))).toBe('email');
    expect(channelFor(item('quote', { email: null }), ask('quote'))).toBe(
      'whatsapp',
    );
    expect(
      channelFor(item('quote', { email: null, phone: null }), ask('quote')),
    ).toBeNull();
  });
});
