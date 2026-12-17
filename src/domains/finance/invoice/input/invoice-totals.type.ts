export type TaxSnapshot = {
  taxId?: string | null;
  taxName?: string | null;
  taxRateBps: number; // 750 = 7.5%
  taxInclusive: boolean;
  taxExempt: boolean;
};

export type LineForCalc = {
  quantity: number;
  unitPriceMinor: number;
  tax: TaxSnapshot;
};

export type CalcLineResult = {
  lineNetMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
};

export type CalcInvoiceTotals = {
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
};
