import { BadRequestException } from '@nestjs/common';
import { channelsKey, parseChannels } from '../channel-filter';
import { salesRange } from '../sales-range';

describe('parseChannels', () => {
  it('splits, trims and lowercases', () => {
    expect(parseChannels(' pos, Manual ')).toEqual(['pos', 'manual']);
  });

  it('drops anything that is not a channel name, and repeats', () => {
    expect(parseChannels("pos,pos,x;drop table,'")).toEqual(['pos']);
  });

  it('means every channel when empty', () => {
    expect(parseChannels(undefined)).toBeUndefined();
    expect(parseChannels('')).toBeUndefined();
    expect(parseChannels(',,')).toBeUndefined();
  });

  it('keys the same channels in any order alike', () => {
    expect(channelsKey(['pos', 'manual'])).toBe(channelsKey(['manual', 'pos']));
    expect(channelsKey(undefined)).toBe('all');
  });
});

describe('salesRange', () => {
  const day = 24 * 60 * 60 * 1000;

  it('uses the dates when both are given', () => {
    const r = salesRange({
      preset: '30d',
      fromRaw: '2026-11-01T00:00:00.000Z',
      toRaw: '2026-12-01T00:00:00.000Z',
    });
    expect(r.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(r.bucket).toBe('day');
  });

  it('uses 15-minute buckets for a day', () => {
    const from = new Date('2026-12-01T00:00:00.000Z');
    const to = new Date(from.getTime() + day);
    expect(
      salesRange({ fromRaw: from.toISOString(), toRaw: to.toISOString() })
        .bucket,
    ).toBe('15m');
  });

  it('keeps a named bucket, but not 15 minutes over a long range', () => {
    const base = {
      fromRaw: '2026-01-01T00:00:00.000Z',
      toRaw: '2026-12-01T00:00:00.000Z',
    };
    expect(salesRange({ ...base, bucketRaw: 'month' }).bucket).toBe('month');
    expect(salesRange({ ...base, bucketRaw: '15m' }).bucket).toBe('day');
  });

  it('refuses dates the wrong way round, or nonsense', () => {
    expect(() =>
      salesRange({
        fromRaw: '2026-12-01T00:00:00.000Z',
        toRaw: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow(BadRequestException);
    expect(() => salesRange({ fromRaw: 'soon', toRaw: 'later' })).toThrow(
      BadRequestException,
    );
  });

  it('needs a preset when there are no dates', () => {
    expect(() => salesRange({})).toThrow(BadRequestException);
    expect(salesRange({ preset: '7d' }).bucket).toBe('day');
  });
});
