export type CreateBankAccountInput = {
  label: string;
  /** The store the account belongs to. Every account has one. */
  storeId: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  /** UK sort code / routing number. Required in practice outside Nigeria —
   * a customer can't transfer from an account number alone. */
  sortCode?: string | null;
  tin?: string | null;
  sortOrder?: number;

  /**
   * Paystack bank code, present when the account was picked from the bank
   * list rather than typed. Its presence is what lets the account be marked
   * verified — a free-text bank name can't be resolved.
   */
  bankCode?: string | null;
  /**
   * True when Paystack resolved this account and the merchant accepted the
   * name it returned. Only meaningful alongside bankCode.
   */
  verified?: boolean;

  usableForInvoice?: boolean;
  usableForCheckout?: boolean;
  /** Card payments (the POS machine) are recorded into this account. One
   * per store, like the checkout account. */
  defaultForCard?: boolean;
  instructions?: string | null;
  requireProof?: boolean;
};

/** An account stays in the store it was added to. */
export type UpdateBankAccountInput = Partial<
  Omit<CreateBankAccountInput, 'storeId'>
>;
