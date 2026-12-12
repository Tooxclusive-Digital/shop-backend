import { isReviewEmailHour } from '../review-email-hours';

/** Review emails go out 10am-12pm and 1pm-3pm, the company's own time. */
describe('isReviewEmailHour', () => {
  // Lagos is UTC+1 all year.
  const lagos = (time: string) => new Date(`2026-12-14T${time}:00+01:00`);

  it.each(['10:00', '10:15', '11:15', '11:59', '13:00', '13:15', '14:59'])(
    'sends at %s',
    (time) => {
      expect(isReviewEmailHour('Africa/Lagos', lagos(time))).toBe(true);
    },
  );

  it.each(['00:15', '09:59', '12:00', '12:59', '15:00', '23:15'])(
    'waits at %s',
    (time) => {
      expect(isReviewEmailHour('Africa/Lagos', lagos(time))).toBe(false);
    },
  );

  it('reads UTC, the untouched default, as Lagos', () => {
    for (const zone of ['UTC', '', null, undefined, 'Not/AZone']) {
      expect(isReviewEmailHour(zone, lagos('10:15'))).toBe(true);
      expect(isReviewEmailHour(zone, lagos('15:15'))).toBe(false);
    }
  });

  it("uses the company's own timezone, summer time included", () => {
    // 9:15 UTC is 10:15 in London in July, and 9:15 in December.
    expect(
      isReviewEmailHour('Europe/London', new Date('2026-07-14T09:15:00Z')),
    ).toBe(true);
    expect(
      isReviewEmailHour('Europe/London', new Date('2026-12-14T09:15:00Z')),
    ).toBe(false);
  });
});
