import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  customerAddresses,
  customers,
} from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  isUuid,
} from '../action.types';

// The fields the customer page's "Edit customer" sheet changes, by the
// names the model uses, with the label the sheet shows.
const FIELDS = {
  displayName: 'Display name',
  companyName: 'Company',
  firstName: 'First name',
  lastName: 'Last name',
  phone: 'Phone',
  email: 'Email',
  taxId: 'Tax ID',
} as const;
type Field = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as Field[];

type AddressIn = {
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  country: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (v: unknown, max = 255) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** The address the model sent, with the business's country if none. */
async function addressArg(
  database: db,
  companyId: string,
  raw: unknown,
): Promise<AddressIn | { error: string } | null> {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const line1 = text(a.line1 ?? a.street);
  const city = text(a.city, 100);
  if (!line1 || !city) {
    return {
      error:
        'An address needs at least its street (line1) and city. Ask for whichever is missing.',
    };
  }
  let country = text(a.country, 100);
  if (!country) {
    const [co] = await database
      .select({ country: companies.country })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();
    country = countryName(co?.country) ?? undefined;
  }
  if (!country) return { error: 'Which country is the address in?' };
  return {
    line1,
    line2: text(a.line2) ?? null,
    city,
    state: text(a.state, 100) ?? null,
    country,
  };
}

function countryName(code: string | null | undefined) {
  if (!code) return null;
  if (code.length !== 2) return code;
  try {
    return (
      new Intl.DisplayNames(['en'], { type: 'region' }).of(
        code.toUpperCase(),
      ) ?? null
    );
  } catch {
    return null;
  }
}

const addressLine = (a: Partial<AddressIn> | null | undefined) =>
  a
    ? [a.line1, a.line2, a.city, a.state, a.country].filter(Boolean).join(', ')
    : '—';

/**
 * A new customer: name, phone, email, company and, if given, an address
 * (their default for billing and delivery). Runs through
 * AdminCustomersService.adminCreateCustomer, the Add customer page.
 * Not undone here: a customer is edited or switched off on their page.
 */
@Injectable()
export class CreateCustomerAction implements ActionKind {
  readonly kind = 'create_customer';
  readonly entity = 'customer';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_create_customer;
  readonly undoable = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly customers: AdminCustomersService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const firstName = text(args.firstName, 100);
    const lastName = text(args.lastName, 100);
    const companyName = text(args.companyName, 200);
    const displayName =
      text(args.displayName) ||
      [firstName, lastName].filter(Boolean).join(' ') ||
      companyName;
    if (!displayName) {
      return { error: "Ask for the customer's name." };
    }
    const phone = text(args.phone, 50);
    const email = text(args.email)?.toLowerCase();
    if (email && !EMAIL.test(email)) {
      return { error: `"${email}" doesn't look like an email address.` };
    }
    const address = await addressArg(this.db, scope.companyId, args.address);
    if (address && 'error' in address) return address;

    // The same person already here? Say so rather than make a second.
    const same = await this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        phone: customers.phone,
        billingEmail: customers.billingEmail,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, scope.companyId),
          or(eq(customers.storeId, scope.storeId), isNull(customers.storeId)),
          or(
            email
              ? sql`lower(${customers.billingEmail}) = ${email}`
              : sql`false`,
            phone
              ? sql`regexp_replace(${customers.phone}, '\\D', '', 'g') = ${phone.replace(/\D/g, '')}`
              : sql`false`,
          ),
        ),
      )
      .limit(3)
      .execute();
    const sameEmail = email
      ? same.find((c) => c.billingEmail?.toLowerCase() === email)
      : undefined;
    if (sameEmail) {
      return {
        error: `${sameEmail.displayName} (customerId ${sameEmail.id}) already has ${email}. To change their details, update that customer instead.`,
      };
    }

    const fullName = [firstName, lastName].filter(Boolean).join(' ');
    const rows = [
      { label: 'Name', before: '—', after: displayName },
      // A display name that isn't their name: show what each says.
      ...(fullName && fullName !== displayName
        ? [{ label: 'First and last name', before: '—', after: fullName }]
        : []),
      ...(companyName
        ? [{ label: 'Company', before: '—', after: companyName }]
        : []),
      ...(phone ? [{ label: 'Phone', before: '—', after: phone }] : []),
      ...(email ? [{ label: 'Email', before: '—', after: email }] : []),
      ...(address
        ? [{ label: 'Address', before: '—', after: addressLine(address) }]
        : []),
    ];
    const warnings: string[] = [];
    if (same.length) {
      warnings.push(
        `${same.map((c) => c.displayName).join(', ')} already ${same.length === 1 ? 'has' : 'have'} this phone number.`,
      );
    }
    warnings.push(
      'Adding a customer can’t be undone here: edit them or switch them off on their page.',
    );

    return {
      title: `Add customer ${displayName}`,
      params: {
        displayName,
        firstName: firstName ?? null,
        lastName: lastName ?? null,
        companyName: companyName ?? null,
        phone: phone ?? null,
        email: email ?? null,
        address,
      },
      preview: { summary: 'New customer', rows, warnings },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as {
      displayName: string;
      firstName: string | null;
      lastName: string | null;
      companyName: string | null;
      phone: string | null;
      email: string | null;
      address: AddressIn | null;
    };
    const created = await this.customers.adminCreateCustomer(
      scope.companyId,
      {
        storeId: scope.storeId,
        displayName: p.displayName,
        ...(p.firstName ? { firstName: p.firstName } : {}),
        ...(p.lastName ? { lastName: p.lastName } : {}),
        ...(p.companyName ? { companyName: p.companyName } : {}),
        ...(p.phone ? { phone: p.phone } : {}),
        ...(p.email ? { email: p.email } : {}),
        ...(p.address
          ? {
              address: {
                line1: p.address.line1,
                ...(p.address.line2 ? { line2: p.address.line2 } : {}),
                city: p.address.city,
                ...(p.address.state ? { state: p.address.state } : {}),
                country: p.address.country,
              },
            }
          : {}),
      },
      actor.user.id,
    );
    return { customerId: created.customer?.id ?? null };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused(
      'Adding a customer can’t be undone here: edit them or switch them off on their page.',
    );
  }
}

type CustomerUpdateParams = {
  customerId: string;
  name: string;
  before: Partial<Record<Field, string | null>>;
  after: Partial<Record<Field, string | null>>;
  address: {
    addressId: string | null;
    before: AddressIn | null;
    after: AddressIn;
  } | null;
};

/**
 * A customer's details: name, company, phone, email, tax ID, and their
 * delivery address (the default one changed, or one added when they have
 * none). Runs through AdminCustomersService.updateCustomer and
 * updateCustomerAddress / createCustomerAddress, as the customer page's
 * Edit customer sheet and Addresses card do. Undo puts the old details
 * back; an address that was added stays.
 */
@Injectable()
export class UpdateCustomerAction implements ActionKind {
  readonly kind = 'update_customer';
  readonly entity = 'customer';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_update_customer;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly customers: AdminCustomersService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    if (!isUuid(args.customerId)) {
      return {
        error: args.customerId
          ? `"${String(args.customerId).slice(0, 60)}" isn't a customer id. Look the customer up with find_customers; never make one up.`
          : 'Which customer? Look them up with find_customers and pass their customerId.',
      };
    }
    const current = await this.find(scope, String(args.customerId).trim());
    if (!current) return { error: "That customer isn't in this store." };

    const before: CustomerUpdateParams['before'] = {};
    const after: CustomerUpdateParams['after'] = {};
    for (const f of FIELD_NAMES) {
      if (args[f] === undefined) continue;
      const raw = args[f];
      const next =
        raw === null || (typeof raw === 'string' && !raw.trim())
          ? null
          : String(raw).trim().slice(0, 255);
      if (f === 'displayName' && !next) {
        return { error: 'A customer always keeps a display name.' };
      }
      if (f === 'email' && next && !EMAIL.test(next)) {
        return { error: `"${next}" doesn't look like an email address.` };
      }
      const was = f === 'email' ? current.billingEmail : current[f];
      const value = f === 'email' && next ? next.toLowerCase() : next;
      if ((was ?? null) === value) continue;
      before[f] = was ?? null;
      after[f] = value;
    }

    const addressIn = await addressArg(this.db, scope.companyId, args.address);
    if (addressIn && 'error' in addressIn) return addressIn;
    let address: CustomerUpdateParams['address'] = null;
    if (addressIn) {
      const existing = await this.deliveryAddress(current.id);
      const was = existing
        ? {
            line1: existing.line1,
            line2: existing.line2,
            city: existing.city,
            state: existing.state,
            country: existing.country,
          }
        : null;
      if (addressLine(was) !== addressLine(addressIn)) {
        address = {
          addressId: existing?.id ?? null,
          before: was,
          after: addressIn,
        };
      }
    }

    const changed = Object.keys(after) as Field[];
    if (!changed.length && !address) {
      return {
        error:
          'Pass what to change (displayName, companyName, firstName, lastName, phone, email, taxId or address), different from what they have now.',
      };
    }

    const rows = [
      ...changed.map((f) => ({
        label: FIELDS[f],
        before: before[f] || '—',
        after: after[f] || '(cleared)',
        href: `/customers/${current.id}`,
      })),
      ...(address
        ? [
            {
              label: address.addressId
                ? 'Delivery address'
                : 'New delivery address',
              before: addressLine(address.before),
              after: addressLine(address.after),
              href: `/customers/${current.id}`,
            },
          ]
        : []),
    ];

    return {
      title: `Update ${current.displayName}`,
      params: {
        customerId: current.id,
        name: current.displayName,
        before,
        after,
        address,
      } satisfies CustomerUpdateParams,
      preview: {
        summary: rows.map((r) => r.label).join(', '),
        rows,
        warnings:
          address && !address.addressId
            ? ['They have no address yet: this one becomes their default.']
            : [],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CustomerUpdateParams;
    return this.write(
      p,
      p.before,
      p.after,
      p.address?.before ?? null,
      p.address?.after ?? null,
      scope,
      actor,
      false,
    );
  }

  async undo(
    params: Record<string, unknown>,
    _result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CustomerUpdateParams;
    // An address the card added has no "before" to go back to: it stays.
    const addedAddress = !!p.address && !p.address.addressId;
    const out = await this.write(
      { ...p, address: addedAddress ? null : p.address },
      p.after,
      p.before,
      p.address?.after ?? null,
      addedAddress ? null : (p.address?.before ?? null),
      scope,
      actor,
      true,
    );
    return { ...out, ...(addedAddress ? { skipped: 1 } : {}) };
  }

  // Writes `to` over the fields that still read `from`; any field someone
  // has changed since refuses the whole card.
  private async write(
    p: CustomerUpdateParams,
    from: CustomerUpdateParams['before'],
    to: CustomerUpdateParams['after'],
    addressFrom: AddressIn | null,
    addressTo: AddressIn | null,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
    undoing: boolean,
  ) {
    const current = await this.find(scope, p.customerId);
    if (!current) throw new ActionRefused(`${p.name} no longer exists.`);
    const fields = Object.keys(to) as Field[];
    const edited = fields.filter((f) => {
      const was = f === 'email' ? current.billingEmail : current[f];
      return (was ?? null) !== (from[f] ?? null);
    });
    let addressId = p.address?.addressId ?? null;
    if (addressTo && addressId) {
      const existing = await this.deliveryAddress(p.customerId);
      if (
        !existing ||
        existing.id !== addressId ||
        addressLine(existing) !== addressLine(addressFrom)
      ) {
        edited.push('address' as Field);
      }
    }
    if (edited.length) {
      throw new ActionRefused(
        `${p.name}'s details changed since this card was made, so nothing was ${undoing ? 'put back' : 'changed'}.`,
      );
    }

    if (fields.length) {
      const dto: Record<string, unknown> = { isActive: current.isActive };
      for (const f of fields) {
        dto[f === 'email' ? 'billingEmail' : f] =
          f === 'displayName' ? (to[f] ?? undefined) : (to[f] ?? null);
      }
      await this.customers.updateCustomer(
        scope.companyId,
        p.customerId,
        dto as never,
        actor.user.id,
      );
    }
    if (addressTo) {
      if (addressId) {
        await this.customers.updateCustomerAddress(
          scope.companyId,
          p.customerId,
          addressId,
          {
            line1: addressTo.line1,
            line2: addressTo.line2,
            city: addressTo.city,
            state: addressTo.state,
            country: addressTo.country,
          },
          actor.user.id,
        );
      } else {
        const created = await this.customers.createCustomerAddress(
          scope.companyId,
          p.customerId,
          {
            label: 'Default',
            line1: addressTo.line1,
            ...(addressTo.line2 ? { line2: addressTo.line2 } : {}),
            city: addressTo.city,
            ...(addressTo.state ? { state: addressTo.state } : {}),
            country: addressTo.country,
            isDefaultBilling: true,
            isDefaultShipping: true,
          },
          actor.user.id,
        );
        addressId = (created as { id?: string })?.id ?? null;
      }
    }
    return { customerId: p.customerId, addressId };
  }

  private async find(
    scope: { companyId: string; storeId: string },
    id: string,
  ) {
    const [row] = await this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        companyName: customers.companyName,
        firstName: customers.firstName,
        lastName: customers.lastName,
        phone: customers.phone,
        billingEmail: customers.billingEmail,
        taxId: customers.taxId,
        isActive: customers.isActive,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, scope.companyId),
          eq(customers.id, id),
          or(eq(customers.storeId, scope.storeId), isNull(customers.storeId)),
        ),
      )
      .limit(1)
      .execute();
    return row;
  }

  // The address orders deliver to: the default shipping one, else the
  // first saved (customerOrderAddresses in the admin picks the same).
  private async deliveryAddress(customerId: string) {
    const rows = await this.db
      .select({
        id: customerAddresses.id,
        line1: customerAddresses.line1,
        line2: customerAddresses.line2,
        city: customerAddresses.city,
        state: customerAddresses.state,
        country: customerAddresses.country,
        isDefaultShipping: customerAddresses.isDefaultShipping,
      })
      .from(customerAddresses)
      .where(eq(customerAddresses.customerId, customerId))
      .orderBy(customerAddresses.createdAt)
      .execute();
    return rows.find((r) => r.isDefaultShipping) ?? rows[0] ?? null;
  }
}
