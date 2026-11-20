import { AgentDataService, nextDates } from '../services/agent-data.service';

/**
 * The services data the agent reads for a store that takes bookings: what
 * its booking pages show, and free times from the same availability.
 */
const scope = {
  companyId: 'c1',
  storeId: 's1',
  conversationId: 'conv1',
  customerId: null,
  mode: 'live' as const,
};

const glam = {
  id: 'svc1',
  categoryId: 'cat1',
  name: 'Standard Glam',
  slug: 'standard-glam',
  description: 'Full face makeup.',
  featuresHtml: '<ul><li>Lashes included</li></ul>',
  pricingType: 'flat',
  priceMinor: 8000,
  priceSuffix: null,
  depositPercent: 50,
  durationMinutes: 90,
  maxPartySize: 1,
  isActive: true,
  isBookableOnline: true,
  currency: 'GBP',
};

function setup(
  opts: {
    bookings?: boolean;
    service?: object | null;
    slots?: Record<string, string[]>;
  } = {},
) {
  const bookingServices = {
    storeTakesBookings: jest.fn(async () => opts.bookings ?? true),
    list: jest.fn(async () => [glam]),
    getStoreCurrency: jest.fn(async () => 'GBP'),
    getBySlug: jest.fn(async () => {
      if (opts.service === null) throw new Error('Service not found');
      return { ...glam, ...(opts.service ?? {}) };
    }),
  };
  const categories = {
    list: jest.fn(async () => [{ id: 'cat1', name: 'Makeup', isActive: true }]),
  };
  const addons = {
    list: jest.fn(async () => [
      { name: 'Home service', description: 'We come to you', priceMinor: 2000 },
    ]),
  };
  const slots = {
    getAvailableSlots: jest.fn(
      async (_c: string, _s: string, _id: string, date: string) =>
        (opts.slots?.[date] ?? []).map((startAt) => ({
          resourceId: 'r1',
          startAt,
          endAt: startAt,
        })),
    ),
  };
  const profile = {
    getStorefrontProfile: jest.fn(async () => ({
      team: [
        {
          id: 'r1',
          name: 'Andrea',
          role: 'MUA',
          avatarUrl: null,
          serviceIds: ['svc1'],
        },
        { id: 'r2', name: 'Bisi', role: null, avatarUrl: null, serviceIds: [] },
      ],
      hours: [{ dayOfWeek: 6, open: '09:00', close: '17:00' }],
      location: { name: 'Studio', addressLine: '1 High St', city: 'London' },
      timezone: 'Europe/London',
    })),
  };
  const stores = {
    getPrimaryStoreUrl: jest.fn(async () => ({
      url: 'https://andrea.example/',
    })),
  };

  const service = new AgentDataService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    stores as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    bookingServices as any,
    categories as any,
    addons as any,
    slots as any,
    profile as any,
  );
  return { service, slots, bookingServices };
}

describe('AgentDataService services', () => {
  it('lists the services as the booking pages show them', async () => {
    const { service } = setup();
    const res: any = await service.run('services.list', {}, scope);

    expect(res.bookings).toBe(true);
    expect(res.currency).toBe('GBP');
    expect(res.services).toEqual([
      expect.objectContaining({
        slug: 'standard-glam',
        name: 'Standard Glam',
        category: 'Makeup',
        priceMinor: 8000,
        depositPercent: 50,
        durationMinutes: 90,
        bookableOnline: true,
        link: 'https://andrea.example/services/standard-glam',
        // Only who does it.
        staff: ['Andrea'],
      }),
    ]);
    expect(res.addons).toEqual([
      { name: 'Home service', description: 'We come to you', priceMinor: 2000 },
    ]);
    expect(res.timezone).toBe('Europe/London');
  });

  it('shows nothing for a store that does not take bookings', async () => {
    const { service } = setup({ bookings: false });
    expect(await service.run('services.list', {}, scope)).toEqual({
      bookings: false,
      services: [],
    });
    expect(
      await service.run('services.times', { slug: 'standard-glam' }, scope),
    ).toEqual({ error: "This shop doesn't take bookings." });
  });

  it("gives one day's free times in the store's own time, once each", async () => {
    const { service } = setup({
      slots: {
        // 10:00 and 10:30 in London (GMT in November); two people at 10:00.
        '2026-11-28': [
          '2026-11-28T10:00:00.000Z',
          '2026-11-28T10:00:00.000Z',
          '2026-11-28T10:30:00.000Z',
        ],
      },
    });
    const res: any = await service.run(
      'services.times',
      { slug: 'standard-glam', date: '2026-11-28' },
      scope,
    );
    expect(res).toMatchObject({
      found: true,
      bookableOnline: true,
      timezone: 'Europe/London',
      link: 'https://andrea.example/services/standard-glam',
      days: [{ date: '2026-11-28', times: ['10:00', '10:30'] }],
    });
  });

  it('says so when a day has no free times', async () => {
    const { service } = setup();
    const res: any = await service.run(
      'services.times',
      { slug: 'standard-glam', date: '2026-11-28' },
      scope,
    );
    expect(res.days).toEqual([{ date: '2026-11-28', times: [] }]);
  });

  it('without a day, looks ahead and stops at three days with times', async () => {
    const days = nextDates('Europe/London', 14);
    const { service, slots } = setup({
      slots: {
        [days[1]]: [`${days[1]}T11:00:00.000Z`],
        [days[3]]: [`${days[3]}T12:00:00.000Z`],
        [days[4]]: [`${days[4]}T13:00:00.000Z`],
        [days[6]]: [`${days[6]}T14:00:00.000Z`],
      },
    });
    const res: any = await service.run(
      'services.times',
      { slug: 'standard-glam' },
      scope,
    );
    // Days without times are left out, and it stops at the third.
    expect(res.days.map((d: any) => d.date)).toEqual([
      days[1],
      days[3],
      days[4],
    ]);
    expect(slots.getAvailableSlots).toHaveBeenCalledTimes(5);
  });

  it('sends a service that is not booked online to its page', async () => {
    const { service, slots } = setup({ service: { isBookableOnline: false } });
    expect(
      await service.run('services.times', { slug: 'standard-glam' }, scope),
    ).toEqual({
      found: true,
      name: 'Standard Glam',
      bookableOnline: false,
      link: 'https://andrea.example/services/standard-glam',
    });
    expect(slots.getAvailableSlots).not.toHaveBeenCalled();
  });

  it("says when there's no such service", async () => {
    const { service } = setup({ service: null });
    expect(
      await service.run('services.times', { slug: 'nope' }, scope),
    ).toEqual({ found: false });
  });
});

describe('nextDates', () => {
  it("counts from today in the store's timezone", () => {
    // 23:30 on the 30th in London is already the 1st in Lagos.
    const late = new Date('2026-11-30T23:30:00.000Z');
    expect(nextDates('Europe/London', 2, late)).toEqual([
      '2026-11-30',
      '2026-12-01',
    ]);
    expect(nextDates('Africa/Lagos', 1, late)).toEqual(['2026-12-01']);
  });
});
