export type UpdatePaymentLinkInput = {
  title?: string;
  description?: string;
  status?: 'active' | 'inactive';
  maxUses?: number;
  expiresAt?: string | null;
};
