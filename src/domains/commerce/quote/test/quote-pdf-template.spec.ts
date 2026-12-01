import {
  DEFAULT_QUOTE_COLOUR,
  lineDescriptionHtml,
  quoteColours,
  QuotePdfData,
  renderQuoteHtml,
  richTextToPlain,
} from '../quote-pdf-template';
import { normaliseLineNote, quoteExpiryDay } from '../quote.service';

const base: QuotePdfData = {
  number: 'QT-000150',
  date: '30 Nov 2026',
  validUntil: null,
  supplier: {
    name: 'Ivory Lane Home Ltd',
    address: '14 Admiralty Way\nLekki Phase 1',
    email: 'hello@ivory-lane.example',
    phone: '+234 800 000 0000',
    taxId: '',
  },
  customer: {
    name: 'Brightway Logistics Ltd',
    companyName: '',
    attention: 'Adaeze Okafor',
    address: '',
    email: 'adaeze@example.com',
    phone: '+234 803 000 0000',
    taxId: '',
  },
  logoUrl: null,
  bannerUrl: null,
  colour: null,
  lines: [
    {
      name: 'Home Comfort Gift Set',
      dimensions: null,
      description: 'This set contains:\n- Bath towel\n- Waffle bathrobe',
      quantity: 12,
      unitPrice: '₦350,000.00',
      lineTotal: '₦4,200,000.00',
    },
  ],
  subTotal: '₦4,200,000.00',
  discount: null,
  discountLabel: 'Discount',
  shipping: null,
  adjustment: null,
  tax: null,
  taxLabel: 'Tax',
  total: '₦4,200,000.00',
  taxInclusive: false,
  paymentTerms: null,
  bank: null,
  altPayment: null,
  note: null,
  footerNote: null,
};

describe('lineDescriptionHtml', () => {
  it('prints lines, and lines starting with "-" as bullets', () => {
    expect(
      lineDescriptionHtml(
        'This set contains:\n- Bath towel\n• Candle\n\nGift boxed',
      ),
    ).toBe(
      '<div>This set contains:</div><ul><li>Bath towel</li><li>Candle</li></ul><div class="gap"></div><div>Gift boxed</div>',
    );
  });

  it('escapes what was typed', () => {
    expect(lineDescriptionHtml('<b>Bold</b> & co')).toBe(
      '<div>&lt;b&gt;Bold&lt;/b&gt; &amp; co</div>',
    );
  });

  it('prints nothing for an empty description', () => {
    expect(lineDescriptionHtml('  \n \n')).toBe('');
    expect(lineDescriptionHtml(null)).toBe('');
  });
});

describe('richTextToPlain', () => {
  it("turns the invoice footer's rich text into plain lines", () => {
    expect(
      richTextToPlain(
        '<p>Thank you &amp; <strong>welcome</strong></p><p>Terms apply</p>',
      ),
    ).toBe('Thank you & welcome\nTerms apply');
  });

  it('leaves plain text alone', () => {
    expect(richTextToPlain('  Prices exclude delivery.  ')).toBe(
      'Prices exclude delivery.',
    );
  });
});

describe('quoteColours', () => {
  it("keeps today's dark header when no colour is set", () => {
    expect(quoteColours(null).brand).toBe(DEFAULT_QUOTE_COLOUR);
    expect(quoteColours('not a colour').brand).toBe(DEFAULT_QUOTE_COLOUR);
  });

  it('puts white text on a dark colour and dark text on a light one', () => {
    expect(quoteColours('#2f5d50')).toMatchObject({
      brand: '#2F5D50',
      onBrand: '#FFFFFF',
      accent: '#2F5D50',
    });
    expect(quoteColours('#FDE68A')).toMatchObject({
      onBrand: '#111827',
      accent: '#111827',
    });
  });

  it('never lets anything but a hex colour into the page', () => {
    expect(quoteColours('red; background:url(x)').brand).toBe(
      DEFAULT_QUOTE_COLOUR,
    );
  });
});

describe('renderQuoteHtml', () => {
  it('prints the business name, not a broken image, when there is no logo', () => {
    const html = renderQuoteHtml(base);
    expect(html).not.toContain('<img');
    expect(html).toContain('Ivory Lane Home Ltd');
  });

  it('leaves out the sections a quote has nothing for', () => {
    const html = renderQuoteHtml(base);
    expect(html).not.toContain('Valid until');
    expect(html).not.toContain('How to pay');
    expect(html).not.toContain('>Terms<');
    expect(html).not.toContain('>Notes<');
  });

  it('prints valid until, terms and how to pay when set', () => {
    const html = renderQuoteHtml({
      ...base,
      validUntil: '30 Dec 2026',
      paymentTerms: '70% deposit, balance on delivery',
      bank: {
        bankName: 'GTBank',
        accountName: 'Ivory Lane Home Ltd',
        accountNumber: '0123456789',
        sortCode: '',
      },
      altPayment: { label: '', value: 'ivorylane (PayPal)' },
    });
    expect(html).toContain('Valid until');
    expect(html).toContain('70% deposit, balance on delivery');
    expect(html).toContain('GTBank · 0123456789');
    expect(html).toContain('Use QT-000150 as the reference.');
    expect(html).toContain('ivorylane (PayPal)');
  });

  it("prints each line's description under its name", () => {
    expect(renderQuoteHtml(base)).toContain(
      '<div class="desc"><div>This set contains:</div><ul><li>Bath towel</li><li>Waffle bathrobe</li></ul></div>',
    );
  });

  it('escapes merchant and customer text', () => {
    const html = renderQuoteHtml({
      ...base,
      supplier: { ...base.supplier, name: '<script>x</script>' },
      footerNote: '<p>A &amp; B</p>',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('A &amp; B');
  });
});

describe('normaliseLineNote', () => {
  it('stores a cleared description as none', () => {
    expect(normaliseLineNote('  \r\n ')).toBeNull();
    expect(normaliseLineNote(null)).toBeNull();
    expect(normaliseLineNote(' a\r\nb ')).toBe('a\nb');
  });
});

describe('quoteExpiryDay', () => {
  it('keeps the day and stores midday UTC', () => {
    expect(quoteExpiryDay('2026-12-30')?.toISOString()).toBe(
      '2026-12-30T12:00:00.000Z',
    );
    expect(quoteExpiryDay(null)).toBeNull();
  });

  it('rejects a date that is not one', () => {
    expect(() => quoteExpiryDay('soon')).toThrow();
  });
});
