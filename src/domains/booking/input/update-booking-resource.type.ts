export type UpdateBookingResourceInput = {
  name?: string;
  role?: string;
  avatarMediaId?: string | null;
  timezone?: string;
  isActive?: boolean;
  serviceIds?: string[]; // when provided, fully replaces the assigned set
};
