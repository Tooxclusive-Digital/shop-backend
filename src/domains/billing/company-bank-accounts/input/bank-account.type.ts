export type CreateBankAccountInput = {
  label: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  tin?: string | null;
  sortOrder?: number;
};

export type UpdateBankAccountInput = Partial<CreateBankAccountInput>;
