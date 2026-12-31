import {
  dayToDate,
  extendTo,
  periodAfterPayment,
  SubscriptionDates,
} from '../billing-rules';

/**
 * What support's billing actions do to a subscription: recording a payment
 * against an invoice, and extending without one.
 */
describe('billing rules', () => {
  const lsa: SubscriptionDates = {
    status: 'active',
    billingCycle: 'monthly',
    currentPeriodStart: dayToDate('2026-09-30'),
    currentPeriodEnd: dayToDate('2026-10-31'),
    trialEndsAt: null,
  };

  describe('periodAfterPayment', () => {
    // SC-2026-0011: paid through Nov 30, so the next payment is due Dec 1.
    const november = {
      periodStart: dayToDate('2026-10-31'),
      periodEnd: dayToDate('2026-11-30'),
    };

    it("runs to the day after the invoice's last paid day", () => {
      expect(periodAfterPayment(lsa, november)).toEqual({
        status: 'active',
        currentPeriodStart: dayToDate('2026-10-31'),
        currentPeriodEnd: dayToDate('2026-12-01'),
        trialEndsAt: null,
      });
    });

    it('brings a lapsed subscription back', () => {
      const lapsed = { ...lsa, status: 'past_due' as const };
      expect(periodAfterPayment(lapsed, november)).toMatchObject({
        status: 'active',
        currentPeriodEnd: dayToDate('2026-12-01'),
      });
    });

    it("leaves a subscription that already runs past the invoice's period", () => {
      const ahead = { ...lsa, currentPeriodEnd: dayToDate('2026-12-31') };
      expect(periodAfterPayment(ahead, november)).toBeNull();
    });

    it('leaves it alone for an invoice with no period', () => {
      expect(
        periodAfterPayment(lsa, { periodStart: null, periodEnd: null }),
      ).toBeNull();
    });

    it('covers one billing cycle when the invoice has no end', () => {
      const quarterly = { ...lsa, billingCycle: 'quarterly' as const };
      expect(
        periodAfterPayment(quarterly, {
          periodStart: dayToDate('2026-11-15'),
          periodEnd: null,
        })?.currentPeriodEnd,
      ).toEqual(dayToDate('2027-02-15'));
    });
  });

  describe('extendTo', () => {
    const now = dayToDate('2026-10-31');

    it('keeps an active subscription active to the new date', () => {
      expect(extendTo(lsa, dayToDate('2026-11-30'), now)).toEqual({
        status: 'active',
        currentPeriodEnd: dayToDate('2026-11-30'),
      });
    });

    it('lengthens a trial as a trial', () => {
      const trial = {
        ...lsa,
        status: 'trialing' as const,
        trialEndsAt: dayToDate('2026-11-04'),
      };
      // The end of the 18th in Lagos, not the start of it.
      const end = new Date('2026-11-18T22:59:59Z');
      expect(extendTo(trial, dayToDate('2026-11-18'), now)).toEqual({
        status: 'trialing',
        trialEndsAt: end,
        currentPeriodEnd: end,
      });
    });

    it('leaves a trial running when the daily check runs on its last day', () => {
      const trial = {
        ...lsa,
        status: 'trialing' as const,
        trialEndsAt: dayToDate('2026-11-04'),
      };
      const { trialEndsAt } = extendTo(trial, dayToDate('2026-11-18'), now);

      const checkOn = (day: string) => new Date(`${day}T09:00:00Z`);
      expect(trialEndsAt! > checkOn('2026-11-18')).toBe(true);
      expect(trialEndsAt! > checkOn('2026-11-19')).toBe(false);
    });

    it('reopens a trial that ran out', () => {
      const ended = {
        ...lsa,
        status: 'expired' as const,
        trialEndsAt: dayToDate('2026-10-19'),
      };
      expect(extendTo(ended, dayToDate('2026-11-15'), now).status).toBe(
        'trialing',
      );
    });

    it('brings back a paid subscription that lapsed, as active', () => {
      const lapsed = { ...lsa, status: 'expired' as const };
      expect(extendTo(lapsed, dayToDate('2026-11-15'), now).status).toBe(
        'active',
      );
    });

    it('refuses a date that has passed', () => {
      expect(() => extendTo(lsa, dayToDate('2026-10-30'), now)).toThrow(
        'Pick a date after today.',
      );
    });

    it('refuses a cancelled subscription', () => {
      const cancelled = { ...lsa, status: 'cancelled' as const };
      expect(() => extendTo(cancelled, dayToDate('2026-11-30'), now)).toThrow(
        /cancelled/,
      );
    });
  });

  it('reads a day as midnight UTC and rejects anything else', () => {
    expect(dayToDate('2026-11-30').toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
    expect(() => dayToDate('30/11/2026')).toThrow();
  });
});
