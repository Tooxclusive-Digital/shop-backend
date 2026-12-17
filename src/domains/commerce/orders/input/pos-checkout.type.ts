export type POSCheckoutInput = {
  storeId: string;
  currency?: string;
  originInventoryLocationId: string;

  applyVat: boolean;

  items: {
    variantId: string;
    quantity: number;
    unitPrice?: number | null;
  }[];

  /** Bundles sold at the till, each with the variants picked for it. */
  bundleItems?: {
    bundleProductId: string;
    quantity: number;
    selections: {
      componentProductId: string;
      variantId: string;
      quantity?: number | null;
    }[];
    unitPrice?: number | null;
  }[];

  customItems: {
    name: string;
    quantity: number;
    unitPrice: number;
    note?: string | null;
  }[];

  discounts: {
    label: string;
    amount: number; // major
  }[];

  paymentMethod: 'cash' | 'pos_machine' | 'bank_transfer';

  customer?: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;

  /** Existing customer picked at the counter — wins over the free-text
   * customer fields when both are present. */
  customerId?: string | null;

  /** Loyalty points to redeem (requires customerId). The server computes
   * the discount from loyalty settings — the client never sends a value. */
  loyaltyPoints?: number;

  note?: string | null;

  /** Forwarded as-is to createManualOrder, whose own plan gate is the
   * authority — Enterprise only, same as the manual-order form. See
   * POSCheckoutDto for the full reasoning. */
  fulfillmentModel?: 'stock_first' | 'payment_first';

  /** Applied the same way the standalone order's shipping-fee endpoint
   * does (OrdersService.updateShippingFee) — folded into checkout so a
   * merchant can set it in the one till flow instead of a second edit
   * against the order after the fact. Major units, same as discounts. */
  shippingFee?: number;

  /** Payment First only: a deposit or the whole total taken at the
   * counter (major units). Omitted or 0 leaves the invoice unpaid. */
  amountPaid?: number;

  /** Payment First only: hold the order's stock at the till's location
   * (InventoryStockService.holdOrderStockInTx). */
  holdStock?: boolean;

  /** Paid from the customer's store credit (major units), before the rest
   * by paymentMethod. Needs customerId. */
  storeCreditAmount?: number;
  /** Cash sales: what the customer handed over (major units), printed on
   * the receipt with the change. Ignored for other methods. */
  cashTendered?: number | null;

  /** Client-generated UUID, set only by the mobile till's offline queue
   * (generated the moment the cashier taps "Complete sale", before the
   * request is even attempted). A retried sync for the same queued sale
   * sends the same key — checkout() looks up an existing order by
   * (companyId, idempotencyKey) first and returns it unchanged instead
   * of creating a duplicate. Omitted entirely for a live (online) sale,
   * which has no retry concept and doesn't need one. */
  idempotencyKey?: string | null;
};
