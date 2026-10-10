/// <reference types="jest" />
import {
  BookingProfileService,
  openingHours,
} from '../booking-profile.service';

const COMPANY_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const STORE_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

/** Each select() resolves to the next queued result, whatever the chain. */
function makeDb(selectResults: unknown[][]) {
  const queue = [...selectResults];
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of [
      'from',
      'where',
      'leftJoin',
      'innerJoin',
      'limit',
      'orderBy',
    ]) {
      c[m] = () => c;
    }
    c.execute = () => Promise.resolve(result);
    return c;
  };
  return { select: jest.fn(() => chain(queue.shift() ?? [])) };
}

const cache = {
  getOrSetVersioned: jest.fn(
    (_companyId: string, _key: string[], load: () => unknown) => load(),
  ),
};

describe('openingHours', () => {
  it('opens at the earliest start and closes at the latest end across staff', () => {
    const hours = openingHours([
      { dayOfWeek: 2, startTime: '10:00:00', endTime: '18:00:00' },
      { dayOfWeek: 2, startTime: '09:00:00', endTime: '17:00:00' },
      { dayOfWeek: 2, startTime: '12:00:00', endTime: '19:30:00' },
    ]);

    expect(hours[2]).toEqual({ dayOfWeek: 2, open: '09:00', close: '19:30' });
  });

  it('spans a split shift from its first start to its last end', () => {
    const hours = openingHours([
      { dayOfWeek: 6, startTime: '14:00:00', endTime: '18:00:00' },
      { dayOfWeek: 6, startTime: '08:00:00', endTime: '12:00:00' },
    ]);

    expect(hours[6]).toEqual({ dayOfWeek: 6, open: '08:00', close: '18:00' });
  });

  it('marks a day nobody works as closed, and always returns all seven days', () => {
    const hours = openingHours([
      { dayOfWeek: 2, startTime: '09:00:00', endTime: '17:00:00' },
    ]);

    expect(hours).toHaveLength(7);
    expect(hours[1]).toEqual({ dayOfWeek: 1, open: null, close: null });
    expect(hours.map((h) => h.dayOfWeek)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('BookingProfileService', () => {
  it('lists active staff with the services each one does, plus hours and location', async () => {
    const db = makeDb([
      [
        {
          id: 'r1',
          name: 'Amara Okeke',
          role: 'Braider',
          avatarUrl: null,
          timezone: 'Africa/Lagos',
        },
        {
          id: 'r2',
          name: 'Tolu Adebayo',
          role: 'Senior stylist',
          avatarUrl: 'https://cdn.example/tolu.jpg',
          timezone: 'Africa/Lagos',
        },
      ],
      [
        { resourceId: 'r1', serviceId: 's-braids' },
        { resourceId: 'r2', serviceId: 's-press' },
        { resourceId: 'r2', serviceId: 's-trim' },
      ],
      [{ dayOfWeek: 2, startTime: '09:00:00', endTime: '19:00:00' }],
      [
        {
          name: 'Main location',
          addressLine: 'Admiralty Way',
          city: 'Lekki',
          region: 'Lagos',
          postalCode: null,
          country: 'NG',
          directions: 'Second floor',
        },
      ],
    ]);
    const svc = new BookingProfileService(db as never, cache as never);

    const profile = await svc.getStorefrontProfile(COMPANY_ID, STORE_ID);

    expect(profile.team).toEqual([
      {
        id: 'r1',
        name: 'Amara Okeke',
        role: 'Braider',
        avatarUrl: null,
        serviceIds: ['s-braids'],
      },
      {
        id: 'r2',
        name: 'Tolu Adebayo',
        role: 'Senior stylist',
        avatarUrl: 'https://cdn.example/tolu.jpg',
        serviceIds: ['s-press', 's-trim'],
      },
    ]);
    expect(profile.hours[2]).toEqual({
      dayOfWeek: 2,
      open: '09:00',
      close: '19:00',
    });
    expect(profile.location?.addressLine).toBe('Admiralty Way');
    expect(profile.timezone).toBe('Africa/Lagos');
  });

  it('returns an empty team, closed days and no location for a store with none set up', async () => {
    const db = makeDb([[], []]);
    const svc = new BookingProfileService(db as never, cache as never);

    const profile = await svc.getStorefrontProfile(COMPANY_ID, STORE_ID);

    expect(profile.team).toEqual([]);
    expect(profile.hours.every((h) => h.open === null)).toBe(true);
    expect(profile.location).toBeNull();
    expect(profile.timezone).toBeNull();
    // No staff, so no assignment or hours queries: resources, then location.
    expect(db.select).toHaveBeenCalledTimes(2);
  });
});
