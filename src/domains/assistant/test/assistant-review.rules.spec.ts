import {
  ReviewTurn,
  bySeverity,
  countCards,
  flagsFor,
  plainText,
  triedLines,
} from '../review/assistant-review.rules';

const turn = (over: Partial<ReviewTurn> = {}): ReviewTurn => ({
  logId: 'log-1',
  createdAt: new Date('2026-11-21T14:05:00Z'),
  storeName: 'Ivory Lane',
  personName: 'Amaka Okoye',
  question: 'Make ORD-000031 three lamps',
  reply: 'Check the card and press Confirm.',
  toolCalls: [],
  rating: null,
  cards: [],
  next: null,
  ...over,
});

const kinds = (t: ReviewTurn) => flagsFor(t).map((f) => f.kind);

describe('AI Assistant review rules (no AI)', () => {
  it('leaves a turn that went well alone', () => {
    expect(
      flagsFor(
        turn({
          toolCalls: [
            {
              name: 'propose_edit_order',
              result: { proposed: true, title: 'Change ORD-000031' },
            },
          ],
          cards: [
            {
              kind: 'edit_order',
              title: 'Change ORD-000031',
              status: 'confirmed',
              error: null,
            },
          ],
          next: 'thanks',
          rating: 'good',
        }),
      ),
    ).toEqual([]);
  });

  it('flags cards cancelled, left to expire, failed or undone', () => {
    const card = (status: string) => ({
      kind: 'edit_order',
      title: `Change ORD-${status}`,
      status,
      error: status === 'failed' ? 'Not enough stock' : null,
    });
    expect(
      kinds(
        turn({
          cards: ['cancelled', 'expired', 'failed', 'undone', 'confirmed'].map(
            card,
          ),
        }),
      ),
    ).toEqual(['card_failed', 'card_undone', 'card_cancelled', 'card_expired']);
  });

  it('flags the guards stopping a card, even when a card followed', () => {
    const flags = kinds(
      turn({
        toolCalls: [
          {
            name: 'propose_order_delivery',
            result: {
              error:
                "ORD-000024 wasn't named by the merchant or found by a tool in this chat, so no card was made.",
            },
          },
          {
            name: 'propose_edit_quote',
            result: { error: 'Nobody gave 10,000, so no card was made.' },
          },
          { name: 'propose_edit_order', result: { proposed: true } },
        ],
      }),
    );
    expect(flags).toEqual(['guard_record', 'guard_figure']);
  });

  it('flags a change that ended without a card, not one it recovered from', () => {
    const failed = {
      name: 'propose_edit_order',
      result: { error: 'No line "sofa"' },
    };
    expect(kinds(turn({ toolCalls: [failed] }))).toEqual(['tool_error']);
    expect(
      kinds(
        turn({
          toolCalls: [
            failed,
            { name: 'propose_edit_order', result: { proposed: true } },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('flags a bad rating, "can\'t do that from here" and a correction next', () => {
    expect(
      kinds(
        turn({
          rating: 'bad',
          reply:
            "I can't do that from here yet. Refunds are on the order page.",
          next: 'No, I said the King size',
        }),
      ),
    ).toEqual(['corrected', 'rated_bad', 'said_cant']);
    // An ordinary next message isn't a correction.
    expect(kinds(turn({ next: 'Now send it out' }))).toEqual([]);
    expect(kinds(turn({ next: 'Nothing else, thanks' }))).toEqual([]);
  });

  it('counts each kind of card and what became of it', () => {
    expect(
      countCards([
        { kind: 'edit_order', status: 'confirmed' },
        { kind: 'edit_order', status: 'undone' },
        { kind: 'edit_order', status: 'cancelled' },
        { kind: 'send_quote', status: 'expired' },
      ]),
    ).toEqual([
      {
        kind: 'edit_order',
        made: 3,
        confirmed: 2,
        cancelled: 1,
        expired: 0,
        failed: 0,
        undone: 1,
      },
      {
        kind: 'send_quote',
        made: 1,
        confirmed: 0,
        cancelled: 0,
        expired: 1,
        failed: 0,
        undone: 0,
      },
    ]);
  });

  it('says what the Assistant tried, one line per call', () => {
    expect(
      triedLines([
        { name: 'get_order', result: { found: true } },
        {
          name: 'propose_edit_order',
          result: { proposed: true, title: 'Change ORD-000031' },
        },
        {
          name: 'propose_send_quote',
          result: { error: 'QT-000005 has no price yet' },
        },
      ]),
    ).toEqual([
      'get_order',
      'propose_edit_order → card “Change ORD-000031”',
      'propose_send_quote → QT-000005 has no price yet',
    ]);
  });

  it('lists the most serious first: a guard before a card left to expire', () => {
    const at = (h: number) =>
      new Date(`2026-11-21T${String(h).padStart(2, '0')}:00:00Z`);
    const sorted = bySeverity([
      {
        id: 'expired',
        createdAt: at(9),
        flags: [{ kind: 'card_expired' as const, text: '' }],
      },
      {
        id: 'guard',
        createdAt: at(12),
        flags: [{ kind: 'guard_figure' as const, text: '' }],
      },
      {
        id: 'undone',
        createdAt: at(10),
        flags: [{ kind: 'card_undone' as const, text: '' }],
      },
    ]);
    expect(sorted.map((t) => t.id)).toEqual(['guard', 'undone', 'expired']);
  });

  it('shows a reply as plain text', () => {
    expect(
      plainText(
        'Prepared for [ORD-000031](/sales/orders/01a1fef0): **Delivery**: free.\n\n## Next\nPress Confirm.',
      ),
    ).toBe('Prepared for ORD-000031: Delivery: free.\nNext\nPress Confirm.');
  });
});
