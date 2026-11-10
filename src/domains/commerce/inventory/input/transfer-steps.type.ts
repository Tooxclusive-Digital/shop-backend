/** The inputs to a transfer's steps (docs/transfers/plan.md). */

export type RequestTransferInput = {
  fromLocationId: string;
  toLocationId: string;
  items: {
    productVariantId: string;
    quantity: number;
    toVariantId?: string | null;
  }[];
  notes?: string;
};

export type DispatchTransferInput = {
  /** What actually left, per line. Left out: every line as planned. */
  items?: { productVariantId: string; quantity: number }[];
  notes?: string;
  /** Owner / manager working at both ends: receive it all at once too. */
  receiveNow?: boolean;
};

export type ReceiveTransferInput = {
  items: { productVariantId: string; received: number; damaged?: number }[];
  notes?: string;
};

export type ResolveTransferInput = {
  items: {
    productVariantId: string;
    writeOff?: number;
    returnToOrigin?: number;
  }[];
  notes?: string;
};

export type TransferReasonInput = { reason?: string };
