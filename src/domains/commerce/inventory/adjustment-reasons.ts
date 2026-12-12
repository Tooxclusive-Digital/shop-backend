/**
 * Why stock was added or removed by hand.
 *
 * Kept on the adjustment's movement (meta.reason), so the Stock Losses
 * report can say how much went to damage, theft or own use rather than
 * one "stock removed" figure. Each reason goes one way: stock comes in
 * from a supplier and goes out when damaged, lost or used, while a count
 * correction or Other can go either way.
 */
export const ADJUSTMENT_REASONS = {
  received: { label: 'Received from supplier', direction: 'in' },
  damaged: { label: 'Damaged', direction: 'out' },
  lost: { label: 'Lost or stolen', direction: 'out' },
  own_use: { label: 'Own use', direction: 'out' },
  count_correction: { label: 'Count correction', direction: 'either' },
  other: { label: 'Other', direction: 'either' },
} as const satisfies Record<
  string,
  { label: string; direction: 'in' | 'out' | 'either' }
>;

export type AdjustmentReason = keyof typeof ADJUSTMENT_REASONS;

export const ADJUSTMENT_REASON_KEYS = Object.keys(
  ADJUSTMENT_REASONS,
) as AdjustmentReason[];

export function isAdjustmentReason(value: unknown): value is AdjustmentReason {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(ADJUSTMENT_REASONS, value)
  );
}

/**
 * What's wrong with a reason for this change, or null when it fits:
 * stock can't be damaged into existence, and Other needs a note to say
 * what it was.
 */
export function adjustmentReasonProblem(
  reason: AdjustmentReason,
  delta: number,
  note: string | null | undefined,
): string | null {
  const { direction, label } = ADJUSTMENT_REASONS[reason];
  if (direction === 'in' && delta < 0) {
    return `"${label}" adds stock. Use another reason to remove it.`;
  }
  if (direction === 'out' && delta > 0) {
    return `"${label}" removes stock. Use another reason to add it.`;
  }
  if (reason === 'other' && !note?.trim()) {
    return 'Say what the change is for.';
  }
  return null;
}

/**
 * The movement's note: the reason, and what the person wrote with it.
 * Other is only a placeholder, so its note stands alone.
 */
export function adjustmentNote(
  reason: AdjustmentReason | undefined,
  note: string | null | undefined,
  delta: number,
): string {
  const written = note?.trim() || null;
  if (reason && reason !== 'other') {
    const label = ADJUSTMENT_REASONS[reason].label;
    return written ? `${label}: ${written}` : label;
  }
  return (
    written ??
    (delta > 0 ? `Stock added (+${delta})` : `Stock removed (${delta})`)
  );
}
