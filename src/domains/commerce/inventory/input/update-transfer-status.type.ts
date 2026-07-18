export type UpdateTransferStatusInput = {
  status: 'pending' | 'in_transit' | 'completed' | 'cancelled';
  notes?: string;
};
