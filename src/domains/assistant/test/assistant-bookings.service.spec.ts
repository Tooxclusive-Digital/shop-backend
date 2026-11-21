import {
  AssistantBookingsService,
  bookingPeriod,
} from '../services/assistant-bookings.service';

const scope = { companyId: 'c1', storeId: 's1' };
const presets = (preset?: string) => ({
  from: new Date(`2026-11-0${preset === '7d' ? 1 : 2}T00:00:00Z`),
  to: new Date('2026-11-20T00:00:00Z'),
});

/** A query builder whose reads return the queued rows in order. */
function dbWith(results: unknown[][]) {
  const queue = [...results];
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'leftJoin', 'innerJoin', 'where', 'orderBy']) {
      c[m] = () => c;
    }
    c.execute = async () => queue.shift() ?? [];
    return c;
  };
  return { select: jest.fn(chain) };
}

function build(over: { takes?: boolean; db?: unknown[][] } = {}) {
  const services = {
    storeTakesBookings: jest.fn(async () => over.takes ?? true),
    list: jest.fn(async () => [
      {
        id: 'sv1',
        categoryId: null,
        name: 'Standard Glam',
        pricingType: 'flat',
        priceMinor: 8000,
        priceSuffix: null,
        depositPercent: 50,
        durationMinutes: 90,
        maxPartySize: 1,
        isActive: true,
        isBookableOnline: true,
        currency: 'GBP',
      },
      {
        id: 'sv2',
        categoryId: null,
        name: 'Old Service',
        pricingType: 'flat',
        priceMinor: 2000,
        priceSuffix: null,
        depositPercent: null,
        durationMinutes: 30,
        maxPartySize: 1,
        isActive: false,
        isBookableOnline: true,
        currency: 'GBP',
      },
    ]),
  };
  const addons = {
    list: jest.fn(async () => [{ name: 'Lashes', priceMinor: 1500 }]),
  };
  const categories = { list: jest.fn(async () => []) };
  const profile = {
    getStorefrontProfile: jest.fn(async () => ({ timezone: 'Europe/London' })),
  };
  const db = dbWith(over.db ?? []);
  const service = new AssistantBookingsService(
    db as never,
    services as never,
    addons as never,
    categories as never,
    profile as never,
  );
  return { service, db };
}

describe('bookingPeriod', () => {
  const now = new Date(2026, 10, 21, 15, 0); // Saturday 21 November, 3pm

  it('takes a day range, both days whole', () => {
    const p = bookingPeriod(
      { from: '2026-11-01', to: '2026-11-30' },
      presets,
      'today',
      now,
    );
    expect(p.from).toEqual(new Date(2026, 10, 1));
    expect(p.to).toEqual(new Date(2026, 11, 1));
  });

  it('knows the months and the next days', () => {
    expect(
      bookingPeriod({ range: 'this_month' }, presets, 'today', now),
    ).toMatchObject({
      from: new Date(2026, 10, 1),
      to: new Date(2026, 11, 1),
    });
    expect(
      bookingPeriod({ range: 'last_month' }, presets, 'today', now),
    ).toMatchObject({
      from: new Date(2026, 9, 1),
      to: new Date(2026, 10, 1),
    });
    expect(
      bookingPeriod({ range: 'tomorrow' }, presets, 'today', now),
    ).toMatchObject({
      from: new Date(2026, 10, 22),
      to: new Date(2026, 10, 23),
    });
  });

  it("uses the tools' presets for the rest, and the fallback for nonsense", () => {
    expect(bookingPeriod({ range: '7d' }, presets, 'today', now).from).toEqual(
      presets('7d').from,
    );
    expect(
      bookingPeriod({ range: 'someday' }, presets, 'this_month', now).label,
    ).toBe('this_month');
  });
});

describe('AssistantBookingsService', () => {
  it("says so for a store that doesn't take bookings", async () => {
    const { service } = build({ takes: false });
    expect(await service.run('get_services', {}, scope, presets)).toEqual({
      bookings: false,
      note: "This store doesn't take bookings.",
    });
  });

  it('lists the services with price, deposit and who does them', async () => {
    const { service } = build({
      db: [[{ serviceId: 'sv1', name: 'Tolu' }]],
    });
    const res: any = await service.run('get_services', {}, scope, presets);
    expect(res).toMatchObject({
      total: 2,
      active: 1,
      bookableOnline: 1,
      currency: 'GBP',
    });
    expect(res.services[0]).toMatchObject({
      name: 'Standard Glam',
      price: 80,
      depositPercent: 50,
      deposit: 40,
      minutes: 90,
      active: true,
      doneBy: ['Tolu'],
    });
    expect(res.services[1]).toMatchObject({ active: false, deposit: null });
    expect(res.addOns).toEqual([{ name: 'Lashes', price: 15 }]);
  });

  const appointment = (over: Record<string, unknown>) => ({
    id: 'a',
    startAt: new Date('2026-11-21T10:00:00Z'),
    endAt: new Date('2026-11-21T11:30:00Z'),
    status: 'confirmed',
    paymentStatus: 'succeeded',
    priceMinor: 8000,
    depositMinor: 4000,
    currency: 'GBP',
    partySize: 1,
    source: 'storefront',
    orderId: null,
    customerId: 'cu1',
    guestName: null,
    customerNote: null,
    service: 'Standard Glam',
    staff: 'Tolu',
    customer: 'Ada',
    ...over,
  });

  it("sums a period's bookings, payments, services, staff and days", async () => {
    const rows = [
      appointment({ orderId: 'o1' }),
      appointment({
        id: 'b',
        status: 'completed',
        orderId: 'o2',
        customerId: 'cu2',
      }),
      appointment({
        id: 'c',
        service: 'Bridal Trial Session',
        priceMinor: 15000,
        depositMinor: 7500,
        startAt: new Date('2026-11-24T10:00:00Z'),
        customerId: null,
        guestName: 'Bisi',
      }),
      appointment({ id: 'd', status: 'cancelled' }),
      appointment({ id: 'e', status: 'no_show' }),
    ];
    const { service } = build({
      db: [
        rows,
        [
          { orderId: 'o1', amountMinor: 4000 },
          { orderId: 'o2', amountMinor: 8000 },
        ],
      ],
    });
    const res: any = await service.run(
      'get_booking_summary',
      {},
      scope,
      presets,
    );
    expect(res).toMatchObject({
      period: 'this_month',
      bookings: 3,
      completed: 1,
      valueBooked: 310,
      depositsDue: 155,
      paid: 120,
      cancelled: 1,
      cancellationRate: 20,
      noShows: 1,
      noShowRate: 50,
      customers: 3,
    });
    expect(res.byService[0]).toEqual({
      name: 'Standard Glam',
      bookings: 2,
      value: 160,
      cancelled: 1,
      noShows: 1,
    });
    expect(res.busiestDays[0]).toEqual({ day: 'Saturday', bookings: 2 });
  });

  it("gives one service's figures when asked", async () => {
    const rows = [
      appointment({ service: 'Basic wig installation', priceMinor: 5000 }),
      appointment({ id: 'b', service: 'Wig Corn-row', priceMinor: 3500 }),
      appointment({ id: 'c', service: 'Standard Glam' }),
      appointment({
        id: 'd',
        service: 'Basic wig installation',
        status: 'cancelled',
      }),
    ];
    const { service } = build({ db: [rows] });
    const res: any = await service.run(
      'get_booking_summary',
      { service: 'wig' },
      scope,
      presets,
    );
    expect(res).toMatchObject({
      service: 'wig',
      bookings: 2,
      valueBooked: 85,
      cancelled: 1,
    });
  });

  it('filters the Schedule by service, staff and status', async () => {
    const rows = [
      appointment({}),
      appointment({ id: 'b', service: 'Wig Corn-row', staff: 'Kemi' }),
      appointment({ id: 'c', status: 'cancelled' }),
    ];
    const { service } = build({ db: [rows] });
    const res: any = await service.run(
      'get_appointments',
      { service: 'glam', staff: 'tolu', status: 'confirmed' },
      scope,
      presets,
    );
    expect(res.total).toBe(1);
    expect(res.appointments[0]).toMatchObject({
      service: 'Standard Glam',
      staff: 'Tolu',
      price: 80,
      paid: true,
    });
  });
});
