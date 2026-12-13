/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import {
  TRACKING_ALPHABET,
  ensureTrackingCode,
  formatTrackingCode,
  newTrackingCode,
  normalizeTrackingCode,
} from '../tracking-code';
import { courierChoice, courierLabel } from '../couriers';
import { deliveryTimeline, type TimelineEvent } from '../timeline';

describe('tracking numbers', () => {
  it('are 8 characters with nothing that reads as another one', () => {
    for (let i = 0; i < 200; i++) {
      const code = newTrackingCode();
      expect(code).toHaveLength(8);
      for (const ch of code) expect(TRACKING_ALPHABET).toContain(ch);
    }
    for (const ch of ['I', 'L', 'O', '0', '1']) {
      expect(TRACKING_ALPHABET).not.toContain(ch);
    }
  });

  it('are shown with a dash in the middle', () => {
    expect(formatTrackingCode('7KQ4M9XP')).toBe('7KQ4-M9XP');
  });

  it('are found however the shopper types them', () => {
    expect(normalizeTrackingCode('7kq4-m9xp')).toBe('7KQ4M9XP');
    expect(normalizeTrackingCode(' 7KQ4 M9XP ')).toBe('7KQ4M9XP');
    expect(normalizeTrackingCode('7KQ4M9XP')).toBe('7KQ4M9XP');
  });

  it("aren't anything that can't be one", () => {
    expect(normalizeTrackingCode('ORD-000214')).toBeNull();
    expect(normalizeTrackingCode('7KQ4-M9X')).toBeNull();
    expect(normalizeTrackingCode('7KQ4-M9X0')).toBeNull();
    expect(normalizeTrackingCode(undefined)).toBeNull();
  });

  describe('ensureTrackingCode', () => {
    const chain = (result: () => Promise<unknown>) => {
      const q: any = {};
      for (const m of [
        'update',
        'set',
        'where',
        'returning',
        'select',
        'from',
        'limit',
      ]) {
        q[m] = jest.fn(() => q);
      }
      q.execute = jest.fn(result);
      return q;
    };

    it('keeps the number an order already has', async () => {
      let call = 0;
      const db = chain(async () =>
        call++ === 0 ? [] : [{ code: 'ABCD2345' }],
      );
      await expect(ensureTrackingCode(db, 'c', 'o')).resolves.toBe('ABCD2345');
    });

    it('tries a new number when one clashes with another order', async () => {
      let call = 0;
      const db = chain(async () => {
        if (call++ === 0) {
          throw Object.assign(new Error('duplicate'), { code: '23505' });
        }
        return [{ code: 'NEWCQDE2' }];
      });
      await expect(ensureTrackingCode(db, 'c', 'o')).resolves.toBe('NEWCQDE2');
    });
  });
});

describe('couriers', () => {
  it('reads the list by name, and Other by the name typed', () => {
    expect(courierLabel('gig')).toBe('GIG Logistics');
    expect(courierLabel('other', 'GUO Transport')).toBe('GUO Transport');
  });

  it('needs a name for Other and takes an optional number', () => {
    expect(() => courierChoice({ courier: 'other' })).toThrow(
      BadRequestException,
    );
    expect(courierChoice({ courier: 'fez', courierRef: ' FZ123 ' })).toEqual({
      courier: 'fez',
      courierName: null,
      courierRef: 'FZ123',
      label: 'Fez Delivery',
    });
    expect(courierChoice({ courier: null })).toBeNull();
  });

  it('refuses a courier not on the list', () => {
    expect(() => courierChoice({ courier: 'kwik' })).toThrow(
      BadRequestException,
    );
  });
});

describe('deliveryTimeline', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 11, h));
  const none = {
    packedAt: null,
    outAt: null,
    deliveredAt: null,
    failedAt: null,
    failedReason: null,
    verifiedBy: null,
  };
  const event = (e: Partial<TimelineEvent>): TimelineEvent => ({
    step: 'packed',
    at: at(9),
    text: null,
    place: null,
    meta: null,
    source: 'system',
    ...e,
  });

  it('reads a delivery from before the timeline from its own times', () => {
    const steps = deliveryTimeline(
      { ...none, packedAt: at(9), outAt: at(10), deliveredAt: at(12) },
      [],
      'Tunde',
    );
    expect(steps.map((s) => [s.step, s.text])).toEqual([
      ['packed', null],
      ['out', 'Tunde'],
      ['delivered', null],
    ]);
  });

  it('keeps every attempt the events remember, in order', () => {
    const steps = deliveryTimeline(
      { ...none, packedAt: at(9), outAt: at(14), failedAt: at(11) },
      [
        event({ step: 'packed', at: at(9) }),
        event({ step: 'out', at: at(10), text: 'Tunde', source: 'rider' }),
        event({
          step: 'failed',
          at: at(11),
          meta: { reason: 'not_home' },
          source: 'rider',
        }),
        event({
          step: 'out',
          at: at(14),
          text: 'GIG Logistics',
          source: 'office',
        }),
      ],
      'GIG Logistics',
    );
    expect(steps.map((s) => s.step)).toEqual([
      'packed',
      'out',
      'failed',
      'out',
    ]);
    expect(steps[2].reason).toBe('not_home');
  });

  it('marks a delivery the shopper confirmed', () => {
    const steps = deliveryTimeline(
      { ...none, outAt: at(10), deliveredAt: at(12), verifiedBy: 'customer' },
      [],
      'GIG Logistics',
    );
    expect(steps.at(-1)).toMatchObject({ step: 'delivered', byCustomer: true });
  });
});
