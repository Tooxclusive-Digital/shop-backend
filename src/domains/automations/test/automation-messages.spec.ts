import {
  TEMPLATES,
  fillMessage,
  firstName,
  itemsPhrase,
  longDay,
  money,
  supplierMessage,
} from '../automation-messages';
import { DEFAULT_QUOTE_MESSAGE } from '../automation-rules';

describe('automation messages', () => {
  it('fills the blanks', () => {
    expect(
      fillMessage(DEFAULT_QUOTE_MESSAGE, {
        'first name': 'Adaeze',
        items: 'Corner sofa',
        date: '10 January',
      }),
    ).toBe(
      'Hello Adaeze, did you get a chance to look at the quote for Corner sofa? The price holds until 10 January. Reply here if you’d like anything changed.',
    );
  });

  it('leaves out the sentence about a date there isn’t one for', () => {
    expect(
      fillMessage(DEFAULT_QUOTE_MESSAGE, {
        'first name': 'Adaeze',
        items: 'Corner sofa',
        date: null,
      }),
    ).toBe(
      'Hello Adaeze, did you get a chance to look at the quote for Corner sofa? Reply here if you’d like anything changed.',
    );
  });

  it('greets a company without a name, and does without the items', () => {
    expect(fillMessage(DEFAULT_QUOTE_MESSAGE, {})).toBe(
      'Hello, did you get a chance to look at the quote? Reply here if you’d like anything changed.',
    );
    expect(
      fillMessage(TEMPLATES.thanks.email, { store: 'Ivory Lane' }),
    ).toMatch(/^Hello, thank you for buying from us\./);
    expect(
      fillMessage(TEMPLATES.reply.whatsapp, {
        store: 'Ivory Lane',
        sender: 'Ngozi',
      }),
    ).toBe(
      'Hi, it’s Ngozi from Ivory Lane. Thank you for your enquiry. What would you like to know, and where should we deliver?',
    );
  });

  it('never leaves a blank showing, whatever is missing', () => {
    for (const template of Object.values(TEMPLATES)) {
      for (const text of Object.values(template)) {
        expect(fillMessage(text, {})).not.toMatch(/\[|\]| {2}/);
      }
    }
  });

  it('keeps an amount whole when a full stop is in it', () => {
    expect(
      fillMessage(TEMPLATES.invoice.email, {
        'first name': 'Tolu',
        amount: '₦42,500.50',
        date: '27 December',
        number: 'INV-0231',
      }),
    ).toContain('₦42,500.50 was due on 27 December for invoice INV-0231.');
  });

  it('greets people, not companies, titles or email addresses', () => {
    expect(firstName({ firstName: 'Amaka' }, 'Amaka Obi')).toBe('Amaka');
    expect(firstName({}, 'Tunde Bakare')).toBe('Tunde');
    expect(firstName({}, 'Greenfield Lodge')).toBeNull();
    expect(firstName({}, 'Mrs Bakare')).toBeNull();
    expect(firstName({}, 'tunde@example.com')).toBeNull();
    expect(firstName({ type: 'business' }, 'Tunde Bakare')).toBeNull();
    expect(firstName({}, null)).toBeNull();
  });

  it('names a few items and counts the rest', () => {
    expect(itemsPhrase([])).toBe('');
    expect(itemsPhrase(['Sofa', 'Sofa'])).toBe('Sofa');
    expect(itemsPhrase(['Sofa', 'Rug'])).toBe('Sofa and Rug');
    expect(itemsPhrase(['Sofa', 'Rug', 'Lamp', 'Desk'])).toBe(
      'Sofa, Rug and 2 more',
    );
  });

  it('writes a supplier order', () => {
    expect(supplierMessage([{ name: 'Lamp', quantity: 4 }])).toBe(
      'Hello, please can we order 4 × Lamp? When could you deliver?',
    );
    expect(
      supplierMessage([
        { name: 'Lamp', quantity: 4 },
        { name: 'Rug', quantity: 2 },
      ]),
    ).toContain('• 4 × Lamp\n• 2 × Rug');
  });

  it('shows kobo only when there are some, and the year only when it isn’t this one', () => {
    expect(money(4250000, 'NGN')).toMatch(/42,500$/);
    expect(money(4250050, 'NGN')).toMatch(/42,500\.50$/);
    const now = new Date('2026-12-30T10:00:00Z');
    expect(longDay(new Date('2026-12-27T10:00:00Z'), now)).toBe('27 December');
    expect(longDay(new Date('2027-01-10T10:00:00Z'), now)).toBe(
      '10 January 2027',
    );
  });
});
