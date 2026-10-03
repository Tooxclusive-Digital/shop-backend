import { normalizeOrderAddress, orderAddressFromSaved } from '../order-address';

// Manual orders stored the admin form's line1/line2, which the order page
// never shows; attaching a customer on the order page stored address1/address2.
describe('order addresses', () => {
  const customer = { billingEmail: 'ada@example.test', phone: '0800' };

  it('maps a form address onto the order page keys and fills the contact', () => {
    expect(
      normalizeOrderAddress(
        {
          firstName: 'Ada',
          lastName: 'Obi',
          line1: '12 Allen Avenue',
          line2: 'Flat 3',
          city: 'Ikeja',
          state: 'Lagos',
          country: 'Nigeria',
          phone: null,
        },
        customer,
      ),
    ).toEqual({
      firstName: 'Ada',
      lastName: 'Obi',
      address1: '12 Allen Avenue',
      address2: 'Flat 3',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      email: 'ada@example.test',
      phone: '0800',
    });
  });

  it('leaves an address already in the order shape as it was', () => {
    const storefront = {
      firstName: 'Ada',
      address1: '1 Broad Street',
      address2: null,
      city: 'Lagos',
      email: 'shopper@example.test',
      phone: '0700',
      customerAddressId: 'addr-1',
    };

    expect(normalizeOrderAddress(storefront, customer)).toEqual(storefront);
  });

  it('keeps no address as none', () => {
    expect(normalizeOrderAddress(null, customer)).toBeNull();
    expect(normalizeOrderAddress(undefined, null)).toBeNull();
  });

  it('builds the same keys from a saved address as from a form address', () => {
    const saved = orderAddressFromSaved(
      {
        id: 'addr-1',
        label: 'Office',
        firstName: 'Ada',
        lastName: 'Obi',
        phone: null,
        line1: '12 Allen Avenue',
        line2: null,
        city: 'Ikeja',
        state: 'Lagos',
        postalCode: null,
        country: 'Nigeria',
      },
      customer,
    );

    expect(saved).toEqual({
      customerAddressId: 'addr-1',
      label: 'Office',
      firstName: 'Ada',
      lastName: 'Obi',
      email: 'ada@example.test',
      phone: '0800',
      address1: '12 Allen Avenue',
      address2: null,
      city: 'Ikeja',
      state: 'Lagos',
      postalCode: null,
      country: 'Nigeria',
    });
  });
});
