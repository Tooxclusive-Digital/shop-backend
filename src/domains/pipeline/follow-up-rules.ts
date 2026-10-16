import { BadRequestException } from '@nestjs/common';
import type {
  DealLostReason,
  DealOnHoldReason,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';

/**
 * Follow-ups are due on a day, not at a minute, and the day is Lagos's:
 * there is no store time zone yet, and every cron already runs on
 * Africa/Lagos. A due date is stored as that day's midnight in Lagos,
 * which has no daylight saving, so "+01:00" is exact all year.
 */
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Today in Lagos, as YYYY-MM-DD. */
export function lagosToday(now: Date = new Date()): string {
  return new Date(now.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** The Lagos day a moment falls on, as YYYY-MM-DD. */
export function lagosDayOf(at: Date): string {
  return lagosToday(at);
}

export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`).getTime() + days * DAY_MS;
  return new Date(at).toISOString().slice(0, 10);
}

/** Midnight at the start of a Lagos day. */
export function lagosDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+01:00`);
}

/** The month after a YYYY-MM month, as YYYY-MM. */
export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Midnight at the start of a Lagos month (YYYY-MM). */
export function lagosMonthStart(month: string): Date {
  return lagosDayStart(`${month}-01`);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  return !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

/**
 * Why a deal is on hold, and when to try again. The reason suggests the
 * date; the person can still change it.
 */
export const ON_HOLD_FOLLOW_UP_DAYS: Record<DealOnHoldReason, number> = {
  price: 3,
  approval: 3,
  sample: 7,
  not_ready: 30,
  has_stock: 30,
  other: 7,
};

/** Used when a stage defaults to the needed-by date and the deal has none. */
export const NEEDED_BY_FALLBACK_DAYS = 3;

export type StageForFollowUp = {
  type: PipelineStageType;
  followUpDays: number | null;
  followUpOnNeededBy: boolean;
};

export type FollowUpDecision =
  | { kind: 'none' }
  | { kind: 'date'; day: string }
  | { kind: 'required' };

/**
 * The next follow-up a deal gets on moving into a stage.
 *
 * Won and lost stages need none. Every open or on-hold stage does: the
 * date given, else the stage's default, else the person has to pick one.
 * A date in the past is refused, because the deal would land overdue.
 */
export function decideFollowUp(params: {
  stage: StageForFollowUp;
  today: string;
  given?: string | null;
  onHoldReason?: DealOnHoldReason | null;
  neededBy?: string | null;
}): FollowUpDecision {
  const { stage, today, given, onHoldReason, neededBy } = params;

  if (stage.type === 'won' || stage.type === 'lost') return { kind: 'none' };

  if (given) {
    if (!isDay(given)) {
      throw new BadRequestException('The follow-up date is not a valid date');
    }
    if (given < today) {
      throw new BadRequestException(
        'Pick today or a later day for the next follow-up',
      );
    }
    return { kind: 'date', day: given };
  }

  if (stage.type === 'on_hold') {
    if (!onHoldReason) return { kind: 'required' };
    return {
      kind: 'date',
      day: addDays(today, ON_HOLD_FOLLOW_UP_DAYS[onHoldReason]),
    };
  }

  if (stage.followUpOnNeededBy) {
    if (neededBy && neededBy >= today) return { kind: 'date', day: neededBy };
    return {
      kind: 'date',
      day: addDays(today, stage.followUpDays ?? NEEDED_BY_FALLBACK_DAYS),
    };
  }

  if (stage.followUpDays !== null && stage.followUpDays !== undefined) {
    return { kind: 'date', day: addDays(today, stage.followUpDays) };
  }

  return { kind: 'required' };
}

/**
 * What a move into a stage has to carry. Checked before anything is
 * written, so a refused move changes nothing.
 */
export function assertMoveAllowed(params: {
  targetType: PipelineStageType;
  onHoldReason?: DealOnHoldReason | null;
  lostReason?: DealLostReason | null;
}) {
  const { targetType, onHoldReason, lostReason } = params;

  if (targetType === 'on_hold' && !onHoldReason) {
    throw new BadRequestException('Say why the deal is on hold');
  }
  if (targetType === 'lost' && !lostReason) {
    throw new BadRequestException('Say why the deal was lost');
  }
}

/** Whether a deal in a stage of this type must have a next follow-up. */
export function needsFollowUp(type: PipelineStageType): boolean {
  return type === 'open' || type === 'on_hold';
}
