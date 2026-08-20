export type AddManualOrderServiceItemInput = {
  orderId: string;
  serviceId?: string | null;
  appointmentId: string;
  name: string;
  /** Major units (e.g. 30 = £30) — same convention as AddManualOrderItemInput.unitPrice. */
  unitPrice: number;
  quantity?: number;
  attributes?: unknown;
  metadata?: unknown;
};
