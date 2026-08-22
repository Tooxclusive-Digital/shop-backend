export type RescheduleAppointmentInput = {
  /** New start, ISO 8601. The end is derived from the service duration. */
  startAt: string;

  /** Reassign to a different staff member at the same time, if given. */
  resourceId?: string | null;

  /**
   * Skip the availability check.
   *
   * Merchants do squeeze people in outside their published hours, and
   * making them fight the validator would push them to cancel and
   * rebook — losing the deposit trail. The database overlap constraint
   * still applies, so this cannot double-book a resource.
   */
  force?: boolean;
};
