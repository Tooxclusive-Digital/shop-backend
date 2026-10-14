import { BadRequestException } from '@nestjs/common';
import {
  addDays,
  assertMoveAllowed,
  decideFollowUp,
  isDay,
  lagosDayStart,
  lagosToday,
} from '../follow-up-rules';

const open = (followUpDays: number | null, followUpOnNeededBy = false) => ({
  type: 'open' as const,
  followUpDays,
  followUpOnNeededBy,
});
const today = '2026-10-14';

describe('Lagos days', () => {
  it("rolls over at Lagos midnight, not UTC's", () => {
    // 23:30 UTC is already 00:30 the next day in Lagos.
    expect(lagosToday(new Date('2026-10-14T23:30:00Z'))).toBe('2026-10-15');
    expect(lagosToday(new Date('2026-10-14T22:59:00Z'))).toBe('2026-10-14');
  });

  it('stores a day as its Lagos midnight', () => {
    expect(lagosDayStart('2026-10-15').toISOString()).toBe(
      '2026-10-14T23:00:00.000Z',
    );
  });

  it('adds days across a month and a year', () => {
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('accepts only real dates', () => {
    expect(isDay('2026-10-14')).toBe(true);
    expect(isDay('14/10/2026')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
  });
});

describe('decideFollowUp', () => {
  it("uses the stage's days", () => {
    expect(decideFollowUp({ stage: open(3), today })).toEqual({
      kind: 'date',
      day: '2026-10-17',
    });
  });

  it('prefers the date the person picked', () => {
    expect(
      decideFollowUp({ stage: open(3), today, given: '2026-10-20' }),
    ).toEqual({ kind: 'date', day: '2026-10-20' });
  });

  it('refuses a date in the past', () => {
    expect(() =>
      decideFollowUp({ stage: open(3), today, given: '2026-10-13' }),
    ).toThrow(BadRequestException);
  });

  it('asks for a date when the stage has no default', () => {
    expect(decideFollowUp({ stage: open(null), today })).toEqual({
      kind: 'required',
    });
  });

  it('follows the needed-by date, or falls back to days without one', () => {
    const stage = open(5, true);
    expect(decideFollowUp({ stage, today, neededBy: '2026-10-31' })).toEqual({
      kind: 'date',
      day: '2026-10-31',
    });
    expect(decideFollowUp({ stage, today, neededBy: null })).toEqual({
      kind: 'date',
      day: '2026-10-19',
    });
    // A needed-by date already gone is no use as a follow-up.
    expect(decideFollowUp({ stage, today, neededBy: '2026-10-01' })).toEqual({
      kind: 'date',
      day: '2026-10-19',
    });
  });

  it('takes an on-hold date from the reason', () => {
    const stage = {
      type: 'on_hold' as const,
      followUpDays: null,
      followUpOnNeededBy: false,
    };
    expect(decideFollowUp({ stage, today, onHoldReason: 'price' })).toEqual({
      kind: 'date',
      day: '2026-10-17',
    });
    expect(decideFollowUp({ stage, today, onHoldReason: 'not_ready' })).toEqual(
      { kind: 'date', day: '2026-11-13' },
    );
  });

  it('needs nothing for won and lost', () => {
    for (const type of ['won', 'lost'] as const) {
      expect(
        decideFollowUp({
          stage: { type, followUpDays: 7, followUpOnNeededBy: false },
          today,
          given: '2026-10-20',
        }),
      ).toEqual({ kind: 'none' });
    }
  });
});

describe('assertMoveAllowed', () => {
  it('needs a reason for on hold and for lost', () => {
    expect(() => assertMoveAllowed({ targetType: 'on_hold' })).toThrow(
      BadRequestException,
    );
    expect(() => assertMoveAllowed({ targetType: 'lost' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      assertMoveAllowed({ targetType: 'lost', lostReason: 'price' }),
    ).not.toThrow();
    expect(() => assertMoveAllowed({ targetType: 'open' })).not.toThrow();
  });
});
