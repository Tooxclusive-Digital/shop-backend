import { StorefrontOverridesV1Schema } from '../schema/storefront-override.schema';
import type { Announcement } from '../schema/announcements.schema';
import { runWindow, tally } from '../services/announcement-results.service';

const ID = '0196f1d2-7a3b-7c4d-8e5f-0123456789ab';
const ID2 = '0196f1d2-7a3b-7c4d-8e5f-0123456789ac';

const offer: Announcement = {
  id: ID,
  kind: 'offer',
  enabled: true,
  title: 'Black Friday',
  message: '20% off sofas',
  button: { label: 'Shop the sale', href: '/collections/sofas' },
  discountCode: { id: ID2, code: 'BF20' },
  startsAt: '2026-11-27T23:00:00.000Z',
  endsAt: '2026-12-01T22:59:59.999Z',
  pages: 'all',
  createdAt: '2026-11-23T10:00:00.000Z',
};

const parse = (announcements: unknown) =>
  StorefrontOverridesV1Schema.safeParse({ ui: { announcements } });

describe('ui.announcements in the override', () => {
  it('accepts an offer, an email sign-up and a bar', () => {
    const res = parse([
      offer,
      {
        id: ID2,
        kind: 'emails',
        enabled: true,
        title: 'Join our list',
        createdAt: '2026-11-23T10:00:00.000Z',
      },
      {
        id: '0196f1d2-7a3b-7c4d-8e5f-0123456789ad',
        kind: 'bar',
        enabled: false,
        message: 'Free delivery in Lagos this weekend',
        startsAt: null,
        endsAt: null,
        createdAt: '2026-11-23T10:00:00.000Z',
      },
    ]);
    expect(res.success).toBe(true);
  });

  it('saves a half-written one: the customiser autosaves as you type', () => {
    const res = parse([
      {
        id: ID,
        kind: 'offer',
        enabled: true,
        title: '',
        createdAt: '2026-11-23T10:00:00.000Z',
      },
    ]);
    expect(res.success).toBe(true);
  });

  it('refuses unknown keys, kinds and bad dates', () => {
    expect(parse([{ ...offer, colour: 'red' }]).success).toBe(false);
    expect(parse([{ ...offer, kind: 'banner' }]).success).toBe(false);
    expect(parse([{ ...offer, startsAt: 'next friday' }]).success).toBe(false);
  });

  it('refuses two announcements with the same id', () => {
    expect(parse([offer, { ...offer, title: 'Copy' }]).success).toBe(false);
  });
});

describe('announcement results', () => {
  it('counts each event for its own announcement', () => {
    const counts = [
      { id: ID, event: 'announcement_view', n: 312 },
      { id: ID, event: 'announcement_click', n: 41 },
      { id: ID2, event: 'announcement_view', n: 7 },
      { id: ID, event: 'announcement_code_copy', n: 9 },
    ];
    expect(tally(counts, ID)).toEqual({ views: 312, clicks: 41, copies: 9 });
    expect(tally(counts, ID2)).toEqual({ views: 7, clicks: 0, copies: 0 });
  });

  it('counts code uses from its start to its end', () => {
    const now = new Date('2026-12-10T00:00:00.000Z');
    expect(runWindow(offer, now)).toEqual({
      from: new Date(offer.startsAt!),
      to: new Date(offer.endsAt!),
    });
  });

  it('counts up to now while it runs, from when it was made without a start', () => {
    const now = new Date('2026-11-24T00:00:00.000Z');
    const open = { ...offer, startsAt: null, endsAt: null };
    expect(runWindow(open, now)).toEqual({
      from: new Date(offer.createdAt),
      to: now,
    });
  });
});
