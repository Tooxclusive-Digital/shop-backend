import { guestContactFromCheckout } from '../helpers/guest-contact.helper';

describe('guestContactFromCheckout', () => {
  it('takes the checkout email, lower-cased, and the billing name', () => {
    expect(
      guestContactFromCheckout({
        email: '  Ada@Example.com ',
        billingAddress: {
          firstName: 'Ada',
          lastName: 'Okafor',
          phone: '0803 000 0000',
        },
        shippingAddress: { firstName: 'Chidi', lastName: 'Eze' },
      }),
    ).toEqual({
      email: 'ada@example.com',
      firstName: 'Ada',
      lastName: 'Okafor',
      phone: '0803 000 0000',
    });
  });

  it('falls back to the shipping address for the name and the email', () => {
    expect(
      guestContactFromCheckout({
        email: null,
        billingAddress: null,
        shippingAddress: {
          email: 'chidi@example.com',
          firstName: 'Chidi',
          phone: '08030000000',
        },
      }),
    ).toEqual({
      email: 'chidi@example.com',
      firstName: 'Chidi',
      lastName: null,
      phone: '08030000000',
    });
  });

  it("never mixes one address's name with another's", () => {
    expect(
      guestContactFromCheckout({
        email: 'ada@example.com',
        billingAddress: { lastName: 'Okafor' },
        shippingAddress: { firstName: 'Chidi', lastName: 'Eze' },
      }),
    ).toMatchObject({ firstName: null, lastName: 'Okafor' });
  });

  it('is null without a usable email', () => {
    expect(
      guestContactFromCheckout({
        email: '',
        shippingAddress: { firstName: 'Ada' },
      }),
    ).toBeNull();
    expect(guestContactFromCheckout({ email: 'not-an-email' })).toBeNull();
  });

  it('keeps an email-only guest, without a name', () => {
    expect(guestContactFromCheckout({ email: 'ada@example.com' })).toEqual({
      email: 'ada@example.com',
      firstName: null,
      lastName: null,
      phone: null,
    });
  });

  it('trims long values to fit the customer columns', () => {
    const contact = guestContactFromCheckout({
      email: 'ada@example.com',
      billingAddress: { firstName: 'A'.repeat(150), phone: '0'.repeat(80) },
    });
    expect(contact?.firstName).toHaveLength(100);
    expect(contact?.phone).toHaveLength(50);
  });
});
