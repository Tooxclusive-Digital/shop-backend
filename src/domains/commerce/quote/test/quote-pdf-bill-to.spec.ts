import { escapeHtml, quoteBillTo } from '../quote-pdf.service';

describe('quoteBillTo', () => {
  const quote = { customerName: 'Walk-in enquiry', customerEmail: 'q@x.test' };

  it("prints a linked customer's full Bill To", () => {
    expect(
      quoteBillTo(quote, {
        name: 'The Wheatbaker Hotel',
        attention: 'Procurement Manager',
        email: '',
        phone: '',
        taxId: 'TIN-9',
        companyName: '',
        address: '4 Onitolo Road, Ikoyi, Lagos, Nigeria',
      }),
    ).toEqual({
      name: 'The Wheatbaker Hotel',
      attention: 'Procurement Manager',
      // The customer has no billing email, so the quote's own is kept.
      email: 'q@x.test',
      phone: '',
      taxId: 'TIN-9',
      companyName: '',
      address: '4 Onitolo Road, Ikoyi, Lagos, Nigeria',
    });
  });

  it('prints what was typed on a quote with no customer', () => {
    expect(quoteBillTo(quote, null)).toMatchObject({
      name: 'Walk-in enquiry',
      email: 'q@x.test',
      address: '',
    });
    expect(
      quoteBillTo({ customerName: '  ', customerEmail: null }, null).name,
    ).toBe('Customer');
  });
});

describe('escapeHtml', () => {
  it('escapes what a shopper could type into a quote request', () => {
    expect(escapeHtml('<img src=x onerror="fetch(1)">Tom & Jerry\'s')).toBe(
      '&lt;img src=x onerror=&quot;fetch(1)&quot;&gt;Tom &amp; Jerry&#39;s',
    );
    expect(escapeHtml(null)).toBe('');
  });
});
