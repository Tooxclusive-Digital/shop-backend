import { BASE } from './constant';

export const AccountantPermissions = [
  ...BASE,

  // Orders — visibility only, to reconcile payments against sales
  'orders.read',

  // Inventory — visibility only, for valuation/reporting
  'inventory.read',
  'inventory.items.read',
  'inventory.transfers.read',

  // Locations — needed to view/filter inventory by location
  'locations.read',

  // Products — context for orders/invoices
  'products.read',

  // Invoices — full management
  'billing.invoiceTemplates.read',
  'billing.invoiceTemplates.preview',
  'billing.invoiceBranding.read',
  'billing.invoices.read',
  'billing.invoices.create',
  'billing.invoices.createFromOrder',
  'billing.invoices.updateDraft',
  'billing.invoices.recalculate',
  'billing.invoices.issue',
  'billing.invoices.void',
  'billing.invoices.pdf.preview',
  'billing.invoices.pdf.generate',
  'billing.invoices.documents.read',

  // Payments — full management
  'billing.payments.read',
  'billing.payments.create',
  'billing.payments.confirm',
  'billing.payments.allocate',
  'billing.payments.refund',

  // Taxes — full management (accounting-adjacent config)
  'billing.taxes.read',
  'billing.taxes.create',
  'billing.taxes.update',
  'billing.taxes.delete',

  // Revenue/analytics — read only
  'analytics.read',
];
