export type WeeklyHoursSlotInput = {
  dayOfWeek: number; // 0-6, 0 = Sunday
  startTime: string; // "09:00"
  endTime: string; // "18:00"
  isActive?: boolean;
};

// Fully replaces a resource's weekly schedule with the given slots —
// simpler and less error-prone than incremental add/remove for a small,
// bounded list (at most a handful of shifts per day).
export type SetWeeklyHoursInput = {
  slots: WeeklyHoursSlotInput[];
};
