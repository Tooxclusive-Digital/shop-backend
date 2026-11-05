import { customerAsAppAddress } from '../customer-as-app-address';

describe('customerAsAppAddress (the Expo app until it reads `customer`)', () => {
  const kemi = {
    displayName: 'Kemi Adebayo',
    firstName: 'Kemi',
    lastName: 'Adebayo',
    companyName: null,
    email: 'kemi@example.test',
    phone: '+2348037770142',
    defaultShippingAddress: null,
    defaultBillingAddress: null,
  };

  it('shows a customer with no saved address as name, phone and email', () => {
    const out = customerAsAppAddress({
      shippingAddress: null,
      billingAddress: null,
      customer: kemi,
    });
    expect(out.shippingAddress).toEqual({
      firstName: 'Kemi',
      lastName: 'Adebayo',
      phone: '+2348037770142',
      // The two free lines the app prints under the name.
      address1: '+2348037770142',
      city: 'kemi@example.test',
    });
  });

  it('uses the email alone when there is no phone', () => {
    const out = customerAsAppAddress({
      shippingAddress: null,
      billingAddress: null,
      customer: { ...kemi, phone: null },
    });
    expect(out.shippingAddress).toMatchObject({
      address1: 'kemi@example.test',
      city: null,
    });
  });

  it('names a company customer by its display name', () => {
    const out = customerAsAppAddress({
      shippingAddress: null,
      billingAddress: null,
      customer: {
        ...kemi,
        firstName: null,
        lastName: null,
        displayName: 'Cedar Court Hotel',
      },
    });
    expect(out.shippingAddress).toMatchObject({
      firstName: 'Cedar Court Hotel',
      lastName: null,
    });
  });

  it("uses the customer's saved default address when there is one", () => {
    const saved = {
      firstName: 'Kemi',
      lastName: 'Adebayo',
      phone: '+2348037770142',
      address1: '12 Admiralty Way',
      city: 'Lekki',
      state: 'Lagos',
      country: 'Nigeria',
    };
    const out = customerAsAppAddress({
      shippingAddress: null,
      billingAddress: null,
      customer: { ...kemi, defaultShippingAddress: saved },
    });
    expect(out.shippingAddress).toEqual(saved);
  });

  it('leaves an order with its own address, or no customer, alone', () => {
    const own = { firstName: 'Ada', address1: '1 Allen Avenue' };
    const withAddress = {
      shippingAddress: own,
      billingAddress: null,
      customer: kemi,
    };
    expect(customerAsAppAddress(withAddress)).toBe(withAddress);

    const noCustomer = {
      shippingAddress: null,
      billingAddress: null,
      customer: null,
    };
    expect(customerAsAppAddress(noCustomer)).toBe(noCustomer);
  });
});
