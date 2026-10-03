/// <reference types="jest" />
import {
  buildInvoiceCustomerSnapshot,
  InvoiceSnapshotAddress,
  InvoiceSnapshotCustomer,
} from 'src/domains/billing/invoice/invoice-customer-snapshot';

const customer: InvoiceSnapshotCustomer = {
  displayName: 'Acme Ltd',
  billingEmail: 'ap@acme.test',
  phone: '0800',
  taxId: 'TIN-1',
  companyName: null,
};

const address = (
  overrides: Partial<InvoiceSnapshotAddress> = {},
): InvoiceSnapshotAddress => ({
  line1: '12 Allen Avenue',
  line2: null,
  city: 'Ikeja',
  state: 'Lagos',
  postalCode: null,
  country: 'Nigeria',
  addressee: null,
  companyName: null,
  firstName: null,
  lastName: null,
  ...overrides,
});

describe('buildInvoiceCustomerSnapshot', () => {
  it('names the customer, not the addressee, and puts the addressee on the Attn line', () => {
    const snap = buildInvoiceCustomerSnapshot(
      customer,
      address({ addressee: 'Procurement Manager' }),
    );

    expect(snap.name).toBe('Acme Ltd');
    expect(snap.attention).toBe('Procurement Manager');
    expect(snap.address).toBe('12 Allen Avenue, Ikeja, Lagos, Nigeria');
  });

  it('drops an addressee that is really the street address', () => {
    expect(
      buildInvoiceCustomerSnapshot(
        customer,
        address({ addressee: '12 allen avenue ' }),
      ).attention,
    ).toBe('');
    expect(
      buildInvoiceCustomerSnapshot(
        customer,
        address({ addressee: '12 Allen Avenue, Ikeja, Lagos, Nigeria' }),
      ).attention,
    ).toBe('');
  });

  it('drops an addressee that repeats the customer name', () => {
    expect(
      buildInvoiceCustomerSnapshot(customer, address({ addressee: 'ACME LTD' }))
        .attention,
    ).toBe('');
  });

  it('falls back to the contact name, then "Customer", when the display name is blank', () => {
    const blank = { ...customer, displayName: '  ' };

    expect(
      buildInvoiceCustomerSnapshot(
        blank,
        address({ firstName: 'Ada', lastName: 'Obi' }),
      ).name,
    ).toBe('Ada Obi');
    expect(buildInvoiceCustomerSnapshot(blank, null).name).toBe('Customer');
  });

  it('prefers the address company name and fills blanks without an address', () => {
    expect(
      buildInvoiceCustomerSnapshot(
        { ...customer, companyName: 'Acme Holdings' },
        address({ companyName: 'Acme Lagos' }),
      ).companyName,
    ).toBe('Acme Lagos');

    expect(buildInvoiceCustomerSnapshot(customer, undefined)).toEqual({
      name: 'Acme Ltd',
      attention: '',
      email: 'ap@acme.test',
      phone: '0800',
      taxId: 'TIN-1',
      companyName: '',
      address: '',
    });
  });
});
