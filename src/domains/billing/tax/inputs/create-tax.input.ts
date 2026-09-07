export interface CreateTaxInput {
  storeId: string;
  name: string;
  code?: string | null;
  rateBps: number;
  isInclusive?: boolean;
  isDefault?: boolean;
  isActive?: boolean;

  /** Which channels this tax applies to. Undefined leaves the column
   *  default in place on create, and the stored value untouched on
   *  update. */
  applyToWebsite?: boolean;
  applyToPos?: boolean;
}
