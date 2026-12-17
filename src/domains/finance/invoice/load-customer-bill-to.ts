import { and, eq, sql } from 'drizzle-orm';
import {
  customerAddresses,
  customers,
} from 'src/infrastructure/drizzle/schema';
import {
  buildInvoiceCustomerSnapshot,
  InvoiceCustomerSnapshot,
} from './invoice-customer-snapshot';

/**
 * A customer's Bill To: their details plus their default billing address
 * (else default shipping, else any address). Null when the customer is gone.
 * Shared by invoices (issue and draft preview) and quote PDFs.
 */
export async function loadCustomerBillTo(
  tx: any,
  companyId: string,
  customerId: string,
): Promise<InvoiceCustomerSnapshot | null> {
  const [customer] = await tx
    .select({
      displayName: customers.displayName,
      firstName: customers.firstName,
      lastName: customers.lastName,
      billingEmail: customers.billingEmail,
      phone: customers.phone,
      taxId: customers.taxId,
      companyName: customers.companyName,
    })
    .from(customers)
    .where(
      and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
    )
    .limit(1)
    .execute();

  if (!customer) return null;

  const [address] = await tx
    .select({
      line1: customerAddresses.line1,
      line2: customerAddresses.line2,
      city: customerAddresses.city,
      state: customerAddresses.state,
      postalCode: customerAddresses.postalCode,
      country: customerAddresses.country,
      addressee: customerAddresses.addressee,
      companyName: customerAddresses.companyName,
      firstName: customerAddresses.firstName,
      lastName: customerAddresses.lastName,
    })
    .from(customerAddresses)
    .where(
      and(
        eq(customerAddresses.customerId, customerId),
        eq(customerAddresses.companyId, companyId),
      ),
    )
    .orderBy(
      sql`is_default_billing DESC, is_default_shipping DESC, created_at ASC`,
    )
    .limit(1)
    .execute();

  return buildInvoiceCustomerSnapshot(customer, address);
}
