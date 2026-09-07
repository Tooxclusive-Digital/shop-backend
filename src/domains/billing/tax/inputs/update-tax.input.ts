export interface UpdateTaxInput {
  storeId?: string;
  name?: string;
  code?: string | null;
  rateBps?: number;
  isInclusive?: boolean;
  isDefault?: boolean;
  isActive?: boolean;

  /** Which channels this tax applies to. Undefined leaves the stored
   *  value untouched. */
  applyToWebsite?: boolean;
  applyToPos?: boolean;
}
