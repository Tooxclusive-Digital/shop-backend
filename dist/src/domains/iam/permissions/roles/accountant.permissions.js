"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccountantPermissions = void 0;
const constant_1 = require("./constant");
exports.AccountantPermissions = [
    ...constant_1.BASE,
    'orders.read',
    'inventory.read',
    'inventory.items.read',
    'inventory.transfers.read',
    'locations.read',
    'products.read',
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
    'billing.payments.read',
    'billing.payments.create',
    'billing.payments.confirm',
    'billing.payments.allocate',
    'billing.payments.refund',
    'billing.taxes.read',
    'billing.taxes.create',
    'billing.taxes.update',
    'billing.taxes.delete',
    'analytics.read',
];
//# sourceMappingURL=accountant.permissions.js.map