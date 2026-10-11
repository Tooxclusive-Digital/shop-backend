/// <reference types="jest" />
import {
  billToCompany,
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

  it('falls back to the customer\'s contact, the address\'s recipient, the email, then "Customer"', () => {
    const blank = { ...customer, displayName: '  ' };

    expect(
      buildInvoiceCustomerSnapshot(
        { ...blank, firstName: 'Bola', lastName: 'Ade' },
        address({ firstName: 'Ada', lastName: 'Obi' }),
      ).name,
    ).toBe('Bola Ade');
    expect(
      buildInvoiceCustomerSnapshot(
        blank,
        address({ firstName: 'Ada', lastName: 'Obi' }),
      ).name,
    ).toBe('Ada Obi');
    expect(buildInvoiceCustomerSnapshot(blank, null).name).toBe('ap@acme.test');
    expect(
      buildInvoiceCustomerSnapshot({ ...blank, billingEmail: null }, null).name,
    ).toBe('Customer');
  });

  it("prints the customer's own company, the address's only as a fallback", () => {
    expect(
      buildInvoiceCustomerSnapshot(
        { ...customer, companyName: 'Acme Holdings' },
        address({ companyName: 'Acme Lagos' }),
      ).companyName,
    ).toBe('Acme Holdings');
    expect(
      buildInvoiceCustomerSnapshot(
        customer,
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

  // The Wheatbaker Hotel printed twice: the customer's name and its address's
  // company were the same.
  it('drops a company that only repeats the name', () => {
    const hotel = { ...customer, displayName: 'The Wheatbaker Hotel' };

    expect(
      buildInvoiceCustomerSnapshot(
        hotel,
        address({ companyName: 'the wheatbaker hotel ' }),
      ).companyName,
    ).toBe('');
    expect(
      buildInvoiceCustomerSnapshot(
        { ...hotel, companyName: 'Wheatbaker Hospitality Ltd' },
        address({ companyName: 'The Wheatbaker Hotel' }),
      ).companyName,
    ).toBe('Wheatbaker Hospitality Ltd');
  });
});

describe('billToCompany', () => {
  it('keeps a company only when it says something the name does not', () => {
    expect(billToCompany('The Wheatbaker Hotel', 'The Wheatbaker Hotel')).toBe(
      '',
    );
    expect(billToCompany('Ada Obi', '  ')).toBe('');
    expect(billToCompany('Ada Obi', null)).toBe('');
    expect(billToCompany('Ada Obi', ' Obi Trading ')).toBe('Obi Trading');
  });
});
