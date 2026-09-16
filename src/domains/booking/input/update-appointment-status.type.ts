export type UpdateAppointmentStatusInput = {
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  cancellationReason?: string; // only meaningful when status = 'cancelled'
  internalNote?: string;
  /**
   * Only meaningful when status = 'no_show', and only when a deposit was
   * actually taken: whether the merchant gave it back. Nobody but the
   * merchant knows, and it decides whether the order closes as
   * 'refunded' or 'cancelled'.
   */
  depositRefunded?: boolean;
};
