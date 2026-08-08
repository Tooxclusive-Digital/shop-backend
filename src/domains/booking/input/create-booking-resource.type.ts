export type CreateBookingResourceInput = {
  storeId: string;
  name: string;
  role?: string;
  avatarMediaId?: string;
  timezone?: string;
  isActive?: boolean;
  serviceIds?: string[]; // if omitted/empty, resource can perform ALL services
};
