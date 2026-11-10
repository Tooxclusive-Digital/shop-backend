import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateCustomerAdminDto } from '../dto/update-customer-admin.dto';
import { UpdateCustomerAddressAdminDto } from '../dto/update-customer-address-admin.dto';
import { CreateCustomerDto } from '../dto/register-customer.dto';
import { clearable } from 'src/domains/customers/admin-customers.service';

// The admin forms send a cleared field as "". It used to fail validation (a
// blank last name) or be ignored (a cleared Attention never cleared).
describe('customer update DTOs', () => {
  it('turns cleared customer fields into null and accepts them', async () => {
    const dto = plainToInstance(UpdateCustomerAdminDto, {
      displayName: 'The Wheatbaker Hotel',
      firstName: '',
      lastName: ' ',
      companyName: '',
      billingEmail: '',
      taxId: '',
      phone: '',
      isActive: true,
    });

    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({
      firstName: null,
      lastName: null,
      companyName: null,
      billingEmail: null,
      taxId: null,
      phone: null,
    });
  });

  it('still requires a name, and a real email when one is given', async () => {
    const errors = await validate(
      plainToInstance(UpdateCustomerAdminDto, {
        displayName: '',
        billingEmail: 'not-an-email',
        isActive: true,
      }),
    );

    expect(errors.map((e) => e.property).sort()).toEqual([
      'billingEmail',
      'displayName',
    ]);
  });

  it('turns cleared address fields into null', async () => {
    const dto = plainToInstance(UpdateCustomerAddressAdminDto, {
      addressee: '',
      line2: '',
      postalCode: '',
      line1: '4 Onitolo Road',
    });

    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({
      addressee: null,
      line2: null,
      postalCode: null,
      line1: '4 Onitolo Road',
    });
  });
});

describe('CreateCustomerDto', () => {
  // A business added from the admin gets its own name and company, not a
  // contact's name or its email as the name on its invoices.
  it('accepts a customer name, company and tax ID', async () => {
    const dto = plainToInstance(CreateCustomerDto, {
      storeId: 'store-1',
      email: 'accounts@wheatbaker.test',
      displayName: 'The Wheatbaker Hotel',
      companyName: 'Wheatbaker Hospitality Ltd',
      taxId: 'TIN-9',
    });

    expect(await validate(dto, { whitelist: true })).toEqual([]);
    expect(dto).toMatchObject({
      displayName: 'The Wheatbaker Hotel',
      companyName: 'Wheatbaker Hospitality Ltd',
      taxId: 'TIN-9',
    });
  });
});

describe('CreateCustomerDto without an email', () => {
  // A walk-in or someone with no email can be added by name alone.
  it('accepts a customer with just a name', async () => {
    const dto = plainToInstance(CreateCustomerDto, {
      storeId: 'store-1',
      displayName: 'Mama Chidi',
    });
    expect(await validate(dto, { whitelist: true })).toEqual([]);
  });

  it('still refuses an email that is not one', async () => {
    const dto = plainToInstance(CreateCustomerDto, {
      storeId: 'store-1',
      displayName: 'Mama Chidi',
      email: 'not-an-email',
    });
    expect((await validate(dto)).map((e) => e.property)).toEqual(['email']);
  });
});

describe('clearable', () => {
  it('leaves a field alone, clears it, or saves it trimmed', () => {
    expect(clearable(undefined)).toBeUndefined();
    expect(clearable(null)).toBeNull();
    expect(clearable('   ')).toBeNull();
    expect(clearable(' Procurement Manager ')).toBe('Procurement Manager');
  });
});
