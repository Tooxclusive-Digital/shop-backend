export type CreateDateOverrideInput = {
  date: string; // "2026-12-25"
  isClosed?: boolean; // default true
  startTime?: string; // only meaningful when isClosed = false
  endTime?: string;
  reason?: string;
};
