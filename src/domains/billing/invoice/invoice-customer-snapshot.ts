// Builds the "Bill To" block: frozen onto an invoice when it is issued, shown
// live on a draft invoice and on a quote linked to a customer.
//
// The customer is who is billed: its display name is the name printed, with
// its company under it when that says something different. An address is
// where, plus who it is for (its addressee, printed as "Attn:").

export type InvoiceSnapshotCustomer = {
  displayName: string | null;
  firstName?: string | null;
  lastName?: string | null;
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
  !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The company line under a Bill To name: empty when it only repeats the name
 * ("The Wheatbaker Hotel" twice). Applied when a PDF renders too, so invoices
 * issued before this rule print without the duplicate.
 */
export function billToCompany(
  name: string | null | undefined,
  company: string | null | undefined,
): string {
  const trimmed = company?.trim() ?? '';
  return !trimmed || same(trimmed, name) ? '' : trimmed;
}

export function buildInvoiceCustomerSnapshot(
  customer: InvoiceSnapshotCustomer,
  address?: InvoiceSnapshotAddress | null,
): InvoiceCustomerSnapshot {
  const fullName = (first?: string | null, last?: string | null) =>
    [first, last].filter(Boolean).join(' ').trim();

  // The invoice is addressed to the customer, never to the address's
  // addressee: its display name, else its contact, else the address's
  // recipient (a storefront delivery address), else its email.
  const name =
    customer.displayName?.trim() ||
    fullName(customer.firstName, customer.lastName) ||
    fullName(address?.firstName, address?.lastName) ||
    customer.billingEmail?.trim() ||
    'Customer';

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
    // The customer's own company; an address's is only a fallback for
    // customers saved before the customer had one.
    companyName: billToCompany(
      name,
      customer.companyName?.trim() || address?.companyName,
    ),
    address: addressText,
  };
}
