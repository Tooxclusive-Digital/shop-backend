// Builds the point-in-time "Bill To" block frozen onto an invoice when it is issued.

export type InvoiceSnapshotCustomer = {
  displayName: string | null;
  billingEmail: string | null;
  phone: string | null;
  taxId: string | null;
  companyName: string | null;
};

export type InvoiceSnapshotAddress = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  addressee: string | null;
  companyName: string | null;
  firstName: string | null;
  lastName: string | null;
};

export type InvoiceCustomerSnapshot = {
  name: string;
  attention: string;
  email: string;
  phone: string;
  taxId: string;
  companyName: string;
  address: string;
};

const same = (a: string, b: string | null | undefined) =>
  !!b && a.toLowerCase() === b.trim().toLowerCase();

export function buildInvoiceCustomerSnapshot(
  customer: InvoiceSnapshotCustomer,
  address?: InvoiceSnapshotAddress | null,
): InvoiceCustomerSnapshot {
  const contactName = [address?.firstName, address?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();

  // The invoice is addressed to the customer, never to the address's addressee.
  const name = customer.displayName?.trim() || contactName || 'Customer';

  const addressText = address
    ? [
        address.line1,
        address.line2,
        address.city,
        address.state,
        address.postalCode,
        address.country,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  // The addressee is a contact person ("Attn:"). Drop it when it repeats the
  // name, or when a street address was typed into it.
  const addressee = address?.addressee?.trim() ?? '';
  const attention =
    !addressee ||
    same(addressee, name) ||
    same(addressee, address?.line1) ||
    same(addressee, address?.line2) ||
    same(addressee, addressText)
      ? ''
      : addressee;

  return {
    name,
    attention,
    email: customer.billingEmail ?? '',
    phone: customer.phone ?? '',
    taxId: customer.taxId ?? '',
    companyName: address?.companyName ?? customer.companyName ?? '',
    address: addressText,
  };
}
