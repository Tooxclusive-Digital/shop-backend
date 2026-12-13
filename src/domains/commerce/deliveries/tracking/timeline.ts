import type {
  DeliveryFailedReason,
  DeliveryStep,
  DeliveryStepSource,
} from 'src/infrastructure/drizzle/schema';

/** A row of delivery_events, as read. */
export type TimelineEvent = {
  step: DeliveryStep;
  at: Date;
  text: string | null;
  place: string | null;
  meta: Record<string, unknown> | null;
  source: DeliveryStepSource;
};

/** A step as the shopper sees it. */
export type ShopperStep = {
  step: DeliveryStep;
  at: string;
  /** Out: who carries it. A courier update: its own words. */
  text: string | null;
  place: string | null;
  /** Failed: why. */
  reason: DeliveryFailedReason | null;
  /** Delivered: the shopper confirmed it themselves. */
  byCustomer: boolean;
};

/** What the delivery row itself remembers. */
export type DeliveryTimes = {
  packedAt: Date | null;
  outAt: Date | null;
  deliveredAt: Date | null;
  failedAt: Date | null;
  failedReason: DeliveryFailedReason | null;
  verifiedBy: string | null;
};

const reasonOf = (meta: Record<string, unknown> | null) =>
  typeof meta?.reason === 'string'
    ? (meta.reason as DeliveryFailedReason)
    : null;

/**
 * The shopper's timeline: the delivery's events, plus any step the row
 * remembers that has no event. Deliveries from before the timeline
 * existed (and steps taken while the old code was still running) have
 * their times on the row only, so they still read Packed, Out and
 * Delivered. `carrier` names who has it now, for a step made up from the
 * row.
 */
export function deliveryTimeline(
  d: DeliveryTimes,
  events: TimelineEvent[],
  carrier: string | null,
): ShopperStep[] {
  const steps: ShopperStep[] = events.map((e) => ({
    step: e.step,
    at: e.at.toISOString(),
    text: e.text ?? null,
    place: e.place ?? null,
    reason: e.step === 'failed' ? reasonOf(e.meta) : null,
    byCustomer: e.step === 'delivered' && e.source === 'customer',
  }));
  const has = (step: DeliveryStep) => steps.some((s) => s.step === step);
  const add = (step: DeliveryStep, at: Date | null, extra = {}) => {
    if (!at || has(step)) return;
    steps.push({
      step,
      at: at.toISOString(),
      text: null,
      place: null,
      reason: null,
      byCustomer: false,
      ...extra,
    });
  };

  add('packed', d.packedAt);
  add('out', d.outAt, { text: carrier });
  add('failed', d.failedAt, { reason: d.failedReason });
  add('delivered', d.deliveredAt, {
    byCustomer: d.verifiedBy === 'customer',
  });

  return steps.sort((a, b) => a.at.localeCompare(b.at));
}
