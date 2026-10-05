import { Transform } from 'class-transformer';

/**
 * A cleared optional text field arrives as "" (or whitespace). As null it
 * skips validation (@IsOptional) and clears the column, instead of failing a
 * length check or being ignored.
 */
export const EmptyToNull = () =>
  Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? null : value,
  );
