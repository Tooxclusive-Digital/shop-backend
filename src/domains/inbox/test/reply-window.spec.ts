import { canReply, replyClosesAt } from '../reply-window';

const at = (iso: string) => new Date(iso);

describe('the 24 hours to reply on Instagram', () => {
  const chat = {
    channel: 'instagram',
    lastInboundAt: at('2027-01-02T10:00:00Z'),
  };

  it("closes a day after the customer's last message", () => {
    expect(replyClosesAt(chat)).toEqual(at('2027-01-03T10:00:00Z'));
    expect(canReply(chat, at('2027-01-03T09:59:59Z'))).toBe(true);
    expect(canReply(chat, at('2027-01-03T10:00:00Z'))).toBe(false);
  });

  it('is closed before the customer has written at all', () => {
    expect(canReply({ channel: 'instagram', lastInboundAt: null })).toBe(false);
  });

  it('never closes on the website', () => {
    const web = { channel: 'web', lastInboundAt: at('2020-01-01T00:00:00Z') };
    expect(replyClosesAt(web)).toBeNull();
    expect(canReply(web)).toBe(true);
  });
});
