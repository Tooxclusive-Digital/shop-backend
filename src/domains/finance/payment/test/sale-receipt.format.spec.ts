import {
  cashTenderedMeta,
  lineAmountMinor,
  receiptAmount,
  receiptDate,
  receiptMoney,
  servedByName,
  splitItemName,
  taxLabel,
} from '../sale-receipt.format';
import { saleReceiptTemplate } from '../sale-receipt.template';
import { renderOfferLetter } from 'src/infrastructure/utils/renderOfferLetter';

describe('sale receipt formatting', () => {
  it('prints amounts without a sign, the total with one', () => {
    expect(receiptAmount(15270000)).toBe('152,700.00');
    expect(receiptAmount(0)).toBe('0.00');
    expect(receiptMoney(15270000, 'NGN')).toContain('152,700.00');
    expect(receiptMoney(15270000, 'NGN')).toMatch(/₦|NGN/);
  });

  it('prints the date in Lagos time by default', () => {
    // 13:32 UTC is 14:32 in Lagos.
    expect(receiptDate(new Date('2026-12-17T13:32:04Z'))).toBe(
      '17 Dec 2026, 14:32',
    );
    expect(receiptDate(new Date('2026-12-17T13:32:04Z'), 'Europe/London')).toBe(
      '17 Dec 2026, 13:32',
    );
    expect(receiptDate(new Date('2026-12-17T13:32:04Z'), 'Not/AZone')).toBe(
      '17 Dec 2026, 14:32',
    );
  });

  it('puts the variant on its own line', () => {
    expect(splitItemName('Silk Pillowcase Set - Ivory / Standard')).toEqual({
      title: 'Silk Pillowcase Set',
      variant: 'Ivory / Standard',
    });
    expect(splitItemName('Gift wrap')).toEqual({
      title: 'Gift wrap',
      variant: null,
    });
    expect(splitItemName('Sheet - Fitted - King')).toEqual({
      title: 'Sheet - Fitted',
      variant: 'King',
    });
  });

  it('names who served by first name and initial', () => {
    expect(servedByName('Amaka', 'Okafor')).toBe('Amaka O.');
    expect(servedByName('Amaka', null)).toBe('Amaka');
    expect(servedByName(null, null)).toBeNull();
  });

  it('labels tax with its rate and whether prices include it', () => {
    expect(taxLabel('VAT', 750, true)).toBe('VAT 7.5% (included)');
    expect(taxLabel('VAT', 750, false)).toBe('VAT 7.5%');
    expect(taxLabel('', 0, false)).toBe('Tax');
  });

  it('reads a line price from naira, falling back to minor', () => {
    // unit_price is numeric, so it comes back as a string.
    expect(lineAmountMinor('95000.00', 0)).toBe(9500000);
    expect(lineAmountMinor('95000.00', null)).toBe(9500000);
    expect(lineAmountMinor('1499.99', 149999)).toBe(149999);
    expect(lineAmountMinor(null, 250000)).toBe(250000);
    expect(lineAmountMinor(undefined, undefined)).toBe(0);
  });

  it('keeps cash tendered and change only for cash that covers the amount', () => {
    expect(cashTenderedMeta('cash', 52700, 60000)).toEqual({
      cashTenderedMinor: 6000000,
      changeMinor: 730000,
    });
    expect(cashTenderedMeta('cash', 52700, 52700)).toEqual({
      cashTenderedMinor: 5270000,
      changeMinor: 0,
    });
    expect(cashTenderedMeta('cash', 52700, 50000)).toBeNull();
    expect(cashTenderedMeta('cash', 52700, undefined)).toBeNull();
    expect(cashTenderedMeta('pos', 52700, 60000)).toBeNull();
  });
});

describe('sale receipt template', () => {
  const base = {
    gift: false,
    receipt: {
      title: 'SALES RECEIPT',
      receiptNumber: 'RCT-LEK-000001',
      orderNumber: 'ORD-000001',
      invoiceNumber: 'INV-000001',
      date: '17 Dec 2026, 14:32',
      placeLabel: 'Shop',
      place: 'Lekki',
      servedBy: 'Amaka O.',
      customer: 'Tolu A.',
    },
    items: [
      {
        title: 'Bath Towel',
        variant: 'Sage / Large',
        quantity: 4,
        unitPrice: '9,500.00',
        lineTotal: '38,000.00',
      },
    ],
    totals: {
      itemCount: 4,
      subtotal: '38,000.00',
      discount: null,
      shipping: null,
      taxesAdded: [],
      taxesIncluded: [{ label: 'VAT 7.5% (included)', amount: '2,651.16' }],
      total: '₦38,000.00',
    },
    payments: [
      {
        day: null,
        label: 'Cash',
        amount: '38,000.00',
        reference: null,
        cashTendered: '40,000.00',
        change: '2,000.00',
      },
    ],
    paidSoFar: '₦38,000.00',
    balance: null,
    supplier: {
      name: 'Ivory Lane',
      addressLines: ['14 Admiralty Way'],
      contact: null,
      taxId: null,
    },
    branding: { logoUrl: null },
    footerNote: null,
  };

  it('lists the items, prices, payments and change', () => {
    const html = renderOfferLetter(saleReceiptTemplate(), base);
    expect(html).toContain('Bath Towel');
    expect(html).toContain('4 × 9,500.00');
    expect(html).toContain('₦38,000.00');
    expect(html).toContain('Cash tendered');
    expect(html).toContain('2,000.00');
    expect(html).toContain('VAT 7.5% (included)');
    expect(html).not.toContain('BALANCE DUE');
    expect(html).not.toContain('<img');
  });

  it('shows what is still owed on a part payment', () => {
    const html = renderOfferLetter(saleReceiptTemplate(), {
      ...base,
      receipt: { ...base.receipt, title: 'RECEIPT · PART PAYMENT' },
      paidSoFar: '₦10,000.00',
      balance: '₦28,000.00',
    });
    expect(html).toContain('Paid so far');
    expect(html).toContain('BALANCE DUE');
    expect(html).toContain('₦28,000.00');
  });

  it('leaves every price off a gift receipt', () => {
    const html = renderOfferLetter(saleReceiptTemplate(), {
      ...base,
      gift: true,
      receipt: { ...base.receipt, title: 'GIFT RECEIPT' },
    });
    expect(html).toContain('GIFT RECEIPT');
    expect(html).toContain('Bath Towel');
    expect(html).toContain('× 4');
    expect(html).not.toContain('9,500.00');
    expect(html).not.toContain('38,000.00');
    expect(html).not.toContain('Cash tendered');
    expect(html).not.toContain('Amaka O.');
  });
});
