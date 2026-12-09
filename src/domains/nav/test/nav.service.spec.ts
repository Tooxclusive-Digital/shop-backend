import { NavService } from '../nav.service';

/**
 * The sidebar renders from this one response, so a field resolving
 * wrongly hides a screen a merchant paid for. The cases here are the
 * ones where the answer is not simply "read the row": a company with no
 * subscription at all, and the plan having to reach getPlugins so an
 * Enterprise merchant keeps invoicing.
 */

const COMPANY = 'company-1';

function makeService(
  over: {
    subscription?: unknown;
    plugins?: Record<string, boolean>;
    hasProducts?: boolean;
    hasMultipleLocations?: boolean;
    hasPosSales?: boolean;
    takesBookings?: boolean;
  } = {},
) {
  // The till-sales check: select … from orders … limit 1.
  const tillRows = over.hasPosSales ? [{ one: 1 }] : [];
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => ({ execute: jest.fn().mockResolvedValue(tillRows) }),
        }),
      }),
    }),
  };
  const getPlugins = jest
    .fn()
    .mockResolvedValue(over.plugins ?? { barcodes: false });
  const takesBookings = jest
    .fn()
    .mockResolvedValue(over.takesBookings ?? false);

  const service = new NavService(
    {
      getWithPlan: jest
        .fn()
        .mockResolvedValue(
          over.subscription === undefined ? null : over.subscription,
        ),
    } as never,
    { getPlugins, takesBookings } as never,
    {
      hasAnyProduct: jest.fn().mockResolvedValue(over.hasProducts ?? false),
    } as never,
    {
      hasMultipleLocations: jest
        .fn()
        .mockResolvedValue(over.hasMultipleLocations ?? false),
    } as never,
    db as never,
  );

  return { service, getPlugins, takesBookings };
}

describe('NavService', () => {
  it('reports a company with no subscription without throwing', async () => {
    // A brand-new company hits the sidebar before anything is activated.
    // Nulls are the honest answer; the client decides what to do with
    // them, and anything that throws here blanks the whole nav.
    const { service } = makeService({ subscription: null });

    const ctx = await service.getContext(COMPANY);

    expect(ctx.plan.name).toBeNull();
    expect(ctx.plan.status).toBeNull();
    expect(ctx.bookingsEnabled).toBe(false);
  });

  it('passes the plan name to getPlugins', async () => {
    // Invoicing is on outright for Enterprise regardless of its setting,
    // and getPlugins cannot know that without the plan — so an
    // Enterprise merchant would lose Invoices from the sidebar.
    const { service, getPlugins } = makeService({
      subscription: { plan: { name: 'Enterprise' }, status: 'active' },
    });

    await service.getContext(COMPANY);

    expect(getPlugins).toHaveBeenCalledWith(COMPANY, 'Enterprise');
  });

  it('reads bookings from the stores, not the company copy', async () => {
    // The copy on the subscription can be left on after every store has
    // switched bookings off; the stores decide. The copy goes along only
    // for a company with no store yet (the use case picked at signup).
    const { service, takesBookings } = makeService({
      subscription: { plan: { name: 'Growth' }, bookingsEnabled: true },
      takesBookings: false,
    });

    const ctx = await service.getContext(COMPANY);

    expect(takesBookings).toHaveBeenCalledWith(COMPANY, true);
    expect(ctx.bookingsEnabled).toBe(false);
  });

  it('carries the capability flags through', async () => {
    const { service } = makeService({
      subscription: { plan: { name: 'Growth' } },
      hasProducts: true,
      hasMultipleLocations: true,
      hasPosSales: true,
    });

    const ctx = await service.getContext(COMPANY);

    expect(ctx.capabilities).toEqual({
      hasProducts: true,
      hasMultipleLocations: true,
      hasPosSales: true,
    });
  });

  it('serialises dates as ISO strings', async () => {
    // They cross the wire as JSON either way; doing it here means the
    // client is not parsing one shape from this endpoint and another
    // from /subscriptions/me.
    const when = new Date('2026-01-31T00:00:00.000Z');
    const { service } = makeService({
      subscription: {
        plan: { name: 'Growth' },
        status: 'trialing',
        trialEndsAt: when,
        currentPeriodEnd: when,
      },
    });

    const ctx = await service.getContext(COMPANY);

    expect(ctx.plan.trialEndsAt).toBe('2026-01-31T00:00:00.000Z');
    expect(ctx.plan.currentPeriodEnd).toBe('2026-01-31T00:00:00.000Z');
  });

  it('says whether the company has sold at a till', async () => {
    // A product's "Point of sale" switch only means something once the
    // business uses a till; the app hides it until then.
    expect(
      (await makeService({ hasPosSales: true }).service.getContext(COMPANY))
        .capabilities.hasPosSales,
    ).toBe(true);
    expect(
      (await makeService().service.getContext(COMPANY)).capabilities
        .hasPosSales,
    ).toBe(false);
  });
});
