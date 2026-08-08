export type UpdateAppointmentStatusInput = {
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  cancellationReason?: string; // only meaningful when status = 'cancelled'
  internalNote?: string;
};
