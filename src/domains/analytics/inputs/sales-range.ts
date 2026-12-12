import { BadRequestException } from '@nestjs/common';
import { Preset, resolvePreset } from 'src/infrastructure/utils/resolve-preset';

type Bucket = '15m' | 'day' | 'month';
const BUCKETS: readonly Bucket[] = ['15m', 'day', 'month'];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Three years of days is about 1,100 rows: plenty for any chart. */
const MAX_RANGE_MS = 3 * 366 * DAY_MS;

/**
 * The sales timeseries' range: from and to when both are given, else the
 * named preset.
 *
 * With dates, the bucket is the caller's if it names one, else 15
 * minutes for a day or less (a day plus an hour, for a clock change) and
 * days otherwise. Fifteen-minute buckets stop at two days, so a long
 * range can't ask for tens of thousands of rows.
 */
export function salesRange(args: {
  preset?: Preset;
  fromRaw?: string;
  toRaw?: string;
  bucketRaw?: string;
}): { from: Date; to: Date; bucket: Bucket } {
  const { preset, fromRaw, toRaw, bucketRaw } = args;

  if (fromRaw && toRaw) {
    const from = new Date(fromRaw);
    const to = new Date(toRaw);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      to.getTime() <= from.getTime()
    ) {
      throw new BadRequestException('from must be a date before to');
    }

    const ms = to.getTime() - from.getTime();
    if (ms > MAX_RANGE_MS) {
      throw new BadRequestException('The range can be at most three years');
    }

    const asked = BUCKETS.find((b) => b === bucketRaw);
    let bucket: Bucket = asked ?? (ms <= DAY_MS + HOUR_MS ? '15m' : 'day');
    if (bucket === '15m' && ms > 2 * DAY_MS) bucket = 'day';

    return { from, to, bucket };
  }

  if (!preset) {
    throw new BadRequestException('Give a preset, or from and to');
  }
  return resolvePreset(preset);
}
