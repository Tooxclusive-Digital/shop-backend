import { doneCounts } from '../automation-log.service';

describe('done counts', () => {
  // A Thursday, 9:00 in Lagos.
  const now = new Date('2026-12-31T08:00:00Z');
  const did = (rule: 'quote' | 'orders', day: string, count = 1) => ({
    rule,
    day,
    count,
  });

  it('adds up today, and the week from Monday', () => {
    const done = doneCounts(
      [
        did('quote', '2026-12-31', 3),
        did('quote', '2026-12-31', 1),
        did('quote', '2026-12-28', 2),
        did('quote', '2026-12-27', 40),
        did('orders', '2026-12-30', 9),
      ],
      now,
    );
    expect(done('quote')).toEqual({ today: 4, week: 6 });
    expect(done('orders')).toEqual({ today: 0, week: 9 });
    expect(done('cart')).toEqual({ today: 0, week: 0 });
  });

  it('keeps Sunday in the week that started on the Monday before', () => {
    const log = [did('quote', '2026-12-21', 5), did('quote', '2026-12-28', 1)];
    const sunday = new Date('2026-12-27T12:00:00Z');
    expect(doneCounts([log[0]], sunday)('quote').week).toBe(5);
    expect(doneCounts(log, now)('quote').week).toBe(1);
  });

  it('goes by the day in Lagos', () => {
    // 23:30 on Sunday in UTC is already Monday in Lagos.
    const late = new Date('2026-12-27T23:30:00Z');
    const log = [did('quote', '2026-12-27', 5), did('quote', '2026-12-28', 2)];
    expect(doneCounts(log, late)('quote')).toEqual({ today: 2, week: 2 });
  });
});
