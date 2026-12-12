import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { and, asc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { normalizeGuestPhone } from './guest-phone';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  auditLogs,
  companies,
  customers,
  customerAddresses,
  customerCredentials,
  subscribers,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CreateCustomerAddressAdminInput } from './input/create-customer-address-admin.type';
import { ListCustomersInput } from './input/list-customers.type';
import { UpdateCustomerAddressAdminInput } from './input/update-customer-address-admin.type';
import { UpdateCustomerAdminInput } from './input/update-customer-admin.type';
import { CreateWalkInCustomerInput } from './input/create-walkin-customer.type';
import { CreateCustomerInput } from './input/register-customer.type';
import { BulkCustomerRowDto } from './validators/bulk-customer-row.validator';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MarketingOptInService } from './marketing-opt-in.service';
import { MarketingOptInNotificationService } from '../notification/email/services/marketing-opt-in-notification.service';
import { storeReplyTo } from '../notification/email/store-reply-to';

/**
 * A store's customers: its own, plus storefront accounts, which have no
 * store (CustomerAuthService.register) and belong to the whole company.
 * Without them a shopper who signed up on the storefront showed in no
 * store's customer list, though their orders were linked to them.
 */
const atStore = (storeId: string) =>
  or(eq(customers.storeId, storeId), isNull(customers.storeId));
const atStoreSql = (storeId: string) =>
  sql`AND (${customers.storeId} = ${storeId} OR ${customers.storeId} IS NULL)`;

type Derived = {
  canLogin: boolean;
  loginEmail: string | null; // real or temp
  isTempEmail: boolean;
  tempPassword: string | null;
  normalizedPhone: string | null;
  rawEmail: string | null; // real email only (billing)
};

// An update's optional text field: undefined leaves the column alone, null or
// blank clears it, anything else is saved trimmed.
export function clearable(value: string | null | undefined) {
  if (value === undefined) return undefined;
  return value?.trim() || null;
}

@Injectable()
export class AdminCustomersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly marketingOptIn: MarketingOptInService,
    private readonly marketingOptInNotification: MarketingOptInNotificationService,
  ) {}

  /**
   * Minimal audit log helper.
   * Pass actorUserId from controller (req.user.id).
   */
  private async log(
    companyId: string,
    actorUserId: string | null,
    params: {
      entity: string;
      entityId: string;
      action: string;
      changes?: any;
    },
  ) {
    await this.db
      .insert(auditLogs)
      .values({
        entity: params.entity,
        entityId: params.entityId,
        action: params.action,
        changes: params.changes ?? null,
        userId: actorUserId,
        timestamp: new Date(),
      })
      .execute();
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private readonly EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Common well-known domains and the typo TLDs/suffixes that show up when
  // someone hand-types an address off a business card (dropped/mis-hit key).
  private readonly KNOWN_DOMAIN_TYPOS: Record<string, string> = {
    'gmail.om': 'gmail.com',
    'gmail.con': 'gmail.com',
    'gmail.cm': 'gmail.com',
    'gmail.co': 'gmail.com',
    'yahoo.om': 'yahoo.com',
    'yahoo.con': 'yahoo.com',
    'yahoo.cm': 'yahoo.com',
    'hotmail.om': 'hotmail.com',
    'hotmail.con': 'hotmail.com',
    'outlook.om': 'outlook.com',
    'outlook.con': 'outlook.com',
  };

  /**
   * Bulk imports are hand-transcribed (conference contact lists etc.) and
   * routinely contain typos that still pass a bare email regex — e.g.
   * "name@company.om" (dropped the final "c"). Flags anything that looks
   * like a mis-typed well-known domain so it's excluded rather than
   * silently imported and bounced on the next send.
   */
  private isLikelyValidEmail(email: string): boolean {
    if (!this.EMAIL_RE.test(email)) return false;
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return false;
    return !this.KNOWN_DOMAIN_TYPOS[domain];
  }

  private buildDisplayName(dto: CreateCustomerInput) {
    const first = (dto.firstName ?? '').trim();
    const last = (dto.lastName ?? '').trim();
    const name = `${first} ${last}`.trim();
    if (name.length > 0) return name;
    return dto.email ? this.normalizeEmail(dto.email) : '';
  }

  private generateTempPassword() {
    // simple + strong enough; swap for something else if you prefer
    // e.g. 12 chars with letters+numbers
    const alphabet =
      'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    let out = '';
    for (let i = 0; i < 12; i++)
      out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }

  private normalizePhone(phone: string) {
    // keep digits + leading +
    return phone.trim().replace(/[^\d+]/g, '');
  }

  private makeTempEmailFromPhone(companyId: string, phone: string) {
    const p = this.normalizePhone(phone);
    // include companyId to reduce collision risk across tenants (optional)
    return `${p}.${companyId}@temp.yourapp.local`.toLowerCase();
  }

  private async mapLimit<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, idx: number) => Promise<R>,
  ): Promise<R[]> {
    const out = new Array<R>(items.length);
    let i = 0;

    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (true) {
          const cur = i++;
          if (cur >= items.length) break;
          out[cur] = await fn(items[cur], cur);
        }
      },
    );

    await Promise.all(workers);
    return out;
  }

  private chunk<T>(arr: T[], size: number): T[][] {
    const res: T[][] = [];
    for (let i = 0; i < arr.length; i += size) res.push(arr.slice(i, i + size));
    return res;
  }

  async bulkCreateCustomers(
    companyId: string,
    storeId: string | null,
    rows: any[],
    actorUserId: string | null,
  ) {
    if (!rows?.length) throw new BadRequestException('No rows provided.');

    const dtos: BulkCustomerRowDto[] = new Array(rows.length);
    const derived: Derived[] = new Array(rows.length);

    const seenEmail = new Map<string, number>();
    const seenPhone = new Map<string, number>();
    const dupEmails: string[] = [];
    const dupPhones: string[] = [];
    const skippedEmails: Array<{ row: number; email: string }> = [];

    // ─── 1) Validate + derive (parallel, capped) ──────────────────────────────
    await this.mapLimit(
      rows.map((_, i) => i),
      100,
      async (idx) => {
        const row = rows[idx];

        const dto = plainToInstance(BulkCustomerRowDto, {
          firstName: row.firstName ?? null,
          lastName: row.lastName ?? null,
          email: row.email ?? null,
          phone: row.phone ?? null,
          address: row.address ?? null,
        });

        const errors = await validate(dto, { skipMissingProperties: true });
        if (errors.length) {
          throw new BadRequestException(
            `Row ${idx + 1}: ${errors.map((e) => Object.values(e.constraints ?? {}).join(', ')).join('; ')}`,
          );
        }

        const rawEmailInput = (dto.email ?? '').trim();
        const emailLooksValid =
          !rawEmailInput || this.isLikelyValidEmail(rawEmailInput);
        if (rawEmailInput && !emailLooksValid) {
          skippedEmails.push({ row: idx + 1, email: rawEmailInput });
        }
        const rawEmail = emailLooksValid ? rawEmailInput : '';
        const rawPhone = (dto.phone ?? '').trim();
        const normalizedPhone = rawPhone ? this.normalizePhone(rawPhone) : null;
        const canLogin = Boolean(rawEmail || normalizedPhone);
        const loginEmail = !canLogin
          ? null
          : rawEmail
            ? this.normalizeEmail(rawEmail)
            : this.makeTempEmailFromPhone(companyId, normalizedPhone!);

        dto.email = loginEmail ?? undefined;
        dtos[idx] = dto;
        derived[idx] = {
          canLogin,
          loginEmail,
          isTempEmail: canLogin && !rawEmail && !!normalizedPhone,
          tempPassword: canLogin ? this.generateTempPassword() : null,
          normalizedPhone,
          rawEmail: rawEmail ? this.normalizeEmail(rawEmail) : null,
        };

        if (loginEmail) {
          if (seenEmail.has(loginEmail)) dupEmails.push(loginEmail);
          else seenEmail.set(loginEmail, idx);
        }
        if (normalizedPhone) {
          if (seenPhone.has(normalizedPhone)) dupPhones.push(normalizedPhone);
          else seenPhone.set(normalizedPhone, idx);
        }
      },
    );

    if (dupEmails.length) {
      throw new BadRequestException(
        `Duplicate emails in file: ${[...new Set(dupEmails)].join(', ')}`,
      );
    }
    if (dupPhones.length) {
      throw new BadRequestException(
        `Duplicate phones in file: ${[...new Set(dupPhones)].join(', ')}`,
      );
    }

    // ─── 2) DB duplicate check — store-scoped ────────────────────────────────
    const loginEmails = derived
      .filter((d) => d.loginEmail)
      .map((d) => d.loginEmail!);

    if (loginEmails.length) {
      const EMAIL_CHUNK = 5000;
      const chunks = this.chunk(loginEmails, EMAIL_CHUNK);

      // 2a) Check for duplicates within THIS store — throw so the user can fix
      const storeResults = await Promise.all(
        chunks.map((part) =>
          this.db
            .select({ email: customerCredentials.email })
            .from(customerCredentials)
            .innerJoin(
              customers,
              eq(customerCredentials.customerId, customers.id),
            )
            .where(
              and(
                eq(customerCredentials.companyId, companyId),
                storeId ? eq(customers.storeId, storeId) : undefined,
                inArray(customerCredentials.email, part),
              ),
            )
            .execute(),
        ),
      );

      const existingInStore = storeResults.flat().map((r) => r.email);
      if (existingInStore.length) {
        throw new BadRequestException(
          `Already exist: ${[...new Set(existingInStore)].join(', ')}`,
        );
      }
    }

    // ─── 3) bcrypt all passwords in parallel upfront ──────────────────────────
    // Do this BEFORE the transaction so the tx isn't held open during CPU work
    const canLoginDerived = derived
      .map((d, i) => ({ d, i }))
      .filter(({ d }) => d.canLogin && d.loginEmail && d.tempPassword);

    const passwordHashes = await this.mapLimit(
      canLoginDerived,
      32, // higher concurrency — bcrypt is CPU-bound not IO-bound
      async ({ d }) => bcrypt.hash(d.tempPassword!, 10),
    );

    // Build a map: index → hash for quick lookup inside transaction
    const hashByIndex = new Map<number, string>(
      canLoginDerived.map(({ i }, pos) => [i, passwordHashes[pos]]),
    );

    // ─── 4) Transaction — pure DB work, no CPU blocking ───────────────────────
    const inserted = await this.db.transaction(async (trx) => {
      // 4a) Bulk insert customers
      const customerRows = await trx
        .insert(customers)
        .values(
          dtos.map((d, i) => ({
            companyId,
            storeId,
            displayName: this.buildDisplayName({
              firstName: d.firstName,
              lastName: d.lastName,
              email: derived[i].rawEmail ?? d.phone ?? 'customer',
              storeId: '',
            }),
            type: 'individual' as const,
            firstName: d.firstName ?? null,
            lastName: d.lastName ?? null,
            billingEmail: derived[i].rawEmail ?? null,
            phone: d.phone ?? null,
            // Bulk imports (e.g. conference contact lists) are never
            // pre-consented — opt-in only happens via the confirmation
            // email sent below, never implicitly at import time.
            marketingOptIn: false,
            isActive: true,
          })),
        )
        .onConflictDoUpdate({
          // Matches uq_customers_company_store_billing_email — a bulk
          // re-import always targets one storeId (this method's own
          // param), so the upsert is naturally already scoped per-store;
          // no more need to overwrite storeId on conflict since a
          // conflict now only happens for the same store.
          target: [
            customers.companyId,
            customers.storeId,
            customers.billingEmail,
          ],
          set: { updatedAt: sql`now()` },
        })
        .returning({
          id: customers.id,
          displayName: customers.displayName,
          billingEmail: customers.billingEmail,
          firstName: customers.firstName,
          lastName: customers.lastName,
          phone: customers.phone,
        })
        .execute();

      // 4b) Bulk insert credentials — single insert, no loops
      const credentialValues = canLoginDerived.map(({ d, i }) => ({
        companyId,
        customerId: customerRows[i].id,
        email: d.loginEmail!,
        passwordHash: hashByIndex.get(i)!,
        isVerified: true,
        inviteTokenHash: null,
        inviteExpiresAt: null,
      }));

      if (credentialValues.length) {
        await trx
          .insert(customerCredentials)
          .values(credentialValues)
          .onConflictDoNothing()
          .execute();
      }

      // 4c) Bulk insert addresses — single insert
      const addressValues = dtos
        .map((d, i) => ({ d, i }))
        .filter(({ d }) => d.address?.trim())
        .map(({ d, i }) => ({
          companyId,
          customerId: customerRows[i].id,
          label: 'Default',
          firstName: d.firstName ?? null,
          lastName: d.lastName ?? null,
          line1: d.address!.trim(),
          line2: null,
          city: 'Unknown',
          state: null,
          postalCode: null,
          country: 'Nigeria',
          phone: d.phone ?? null,
          isDefaultBilling: true,
          isDefaultShipping: true,
        }));

      if (addressValues.length) {
        await trx.insert(customerAddresses).values(addressValues).execute();
      }

      // 4d) Bulk insert audit logs — single insert
      await trx
        .insert(auditLogs)
        .values(
          customerRows.map((c, i) => ({
            entity: 'customer',
            entityId: c.id,
            action: 'admin_bulk_created',
            userId: actorUserId,
            timestamp: new Date(),
            changes: {
              loginEmail: derived[i].loginEmail ?? null,
              canLogin: derived[i].canLogin,
              isTempEmail: derived[i].isTempEmail,
              displayName: c.displayName,
            },
          })),
        )
        .execute();

      return customerRows.map((c, i) => ({
        customer: c,
        canLogin: derived[i].canLogin,
        loginEmail: derived[i].loginEmail,
        tempPassword: derived[i].tempPassword,
        isTempEmail: derived[i].isTempEmail,
      }));
    });

    await this.cache.bumpCompanyVersion(companyId);

    this.sendOptInConfirmations(companyId, storeId, inserted).catch((err) =>
      console.error('Failed to send opt-in confirmation emails', err),
    );

    return {
      insertedCount: inserted.length,
      items: inserted,
      skippedEmails,
    };
  }

  /**
   * Bulk-imported contacts (e.g. a conference sign-up sheet) never come
   * pre-consented, so marketingOptIn starts false — this fires the
   * one-time confirmation email that's the only path to true.
   */
  private async sendOptInConfirmations(
    companyId: string,
    storeId: string | null,
    inserted: Array<{
      customer: {
        id: string;
        displayName: string;
        billingEmail: string | null;
      };
    }>,
  ) {
    const withEmail = inserted.filter((r) => r.customer.billingEmail);
    if (!withEmail.length) return;

    const [company, store, logoUrl, replyTo] = await Promise.all([
      this.db
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, companyId))
        .execute()
        .then((rows) => rows[0]),
      storeId
        ? this.db
            .select({ name: stores.name })
            .from(stores)
            .where(eq(stores.id, storeId))
            .execute()
            .then((rows) => rows[0])
        : Promise.resolve(undefined),
      this.marketingOptIn.getBrandingLogoUrl(companyId, storeId),
      storeReplyTo(this.db, storeId).catch(() => undefined),
    ]);
    // Recipients know the store, not the parent company (e.g. Serene vs LSA Group).
    const companyName = store?.name ?? company?.name ?? 'us';

    await this.mapLimit(withEmail, 5, async ({ customer }) => {
      const confirmLink = this.marketingOptIn.buildConfirmUrl(
        customer.id,
        companyId,
      );
      await this.marketingOptInNotification.sendConfirmOptIn({
        email: customer.billingEmail!,
        name: customer.displayName,
        storeName: companyName,
        confirmLink,
        logoUrl,
        replyTo,
        companyId,
        storeId,
      });
    });
  }

  /**
   * Admin creates a customer + credentials with an invite token (invite flow).
   * - customer record is the canonical invoicing entity
   * - credentials handle login/invite
   */
  /**
   * POS counter path: creates a plain customer record with no credentials
   * or invite email — dedupes on phone/email first so repeat walk-ins
   * don't multiply.
   */
  async createWalkInCustomer(
    companyId: string,
    dto: CreateWalkInCustomerInput,
  ) {
    const phone = dto.phone?.trim() || null;
    const email = dto.email?.trim().toLowerCase() || null;

    if (phone || email) {
      // Scoped by storeId too — a customer is a per-store record (see
      // uq_customers_company_store_billing_email and
      // findOrCreateByEmail's identical scoping). A walk-in at this
      // store shouldn't match a customer created at a different store
      // in the same company.
      const [existing] = await this.db
        .select({
          id: customers.id,
          displayName: customers.displayName,
          phone: customers.phone,
          billingEmail: customers.billingEmail,
        })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            eq(customers.storeId, dto.storeId),
            phone
              ? eq(customers.phone, phone)
              : eq(customers.billingEmail, email!),
          ),
        )
        .limit(1)
        .execute();

      if (existing) return { customer: existing, created: false };
    }

    const displayName = [dto.firstName.trim(), dto.lastName?.trim()]
      .filter(Boolean)
      .join(' ');

    const [created] = await this.db
      .insert(customers)
      .values({
        companyId,
        storeId: dto.storeId,
        displayName,
        type: 'individual',
        firstName: dto.firstName.trim(),
        lastName: dto.lastName?.trim() || null,
        billingEmail: email,
        phone,
        marketingOptIn: false,
        isActive: true,
      } as any)
      .returning({
        id: customers.id,
        displayName: customers.displayName,
        phone: customers.phone,
        billingEmail: customers.billingEmail,
      })
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return { customer: created, created: true };
  }

  /**
   * Find-or-create keyed on email alone, for a guest booking: there's no
   * operator picking an existing customer, just the name, email and phone
   * the guest typed. Never matches on phone (a booking always has an
   * email; a phone on its own is a weaker key). Same matching as an
   * online order's guest (findOrCreateByEmailInTx).
   */
  async findOrCreateByEmail(
    companyId: string,
    storeId: string,
    input: { email: string; guestName: string; phone?: string | null },
  ) {
    const [firstName, ...rest] = input.guestName.trim().split(/\s+/);
    const { id, created } = await this.findOrCreateByEmailInTx(
      this.db,
      companyId,
      storeId,
      {
        email: input.email,
        firstName: firstName || null,
        lastName: rest.length ? rest.join(' ') : null,
        phone: input.phone,
      },
    );
    if (created) await this.cache.bumpCompanyVersion(companyId);
    return id;
  }

  /**
   * Find-or-create keyed on email, so a guest who comes back isn't a new
   * customer each time: this store's customer with that email first (any
   * case), then the shopper's storefront account, which has no store (see
   * CustomerAuthService.register), else a new customer at this store.
   *
   * Scoped by store otherwise: a customer is a per-store record (see
   * uq_customers_company_store_billing_email and the "customer does not
   * belong to this store" check in orders.service.ts), so the same guest
   * at two stores of one company is two customers.
   *
   * Runs in the caller's transaction; the caller busts the cache.
   */
  async findOrCreateByEmailInTx(
    tx: db | any,
    companyId: string,
    storeId: string,
    input: {
      email: string;
      firstName?: string | null;
      lastName?: string | null;
      phone?: string | null;
    },
  ): Promise<{ id: string; created: boolean }> {
    const email = input.email.trim().toLowerCase();
    const firstName = input.firstName?.trim() || null;
    const lastName = input.lastName?.trim() || null;
    const phone = input.phone?.trim() || null;

    const findOne = (where: ReturnType<typeof and>) =>
      tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            sql`lower(${customers.billingEmail}) = ${email}`,
            where,
          ),
        )
        .orderBy(asc(customers.createdAt))
        .limit(1)
        .execute()
        .then((rows: { id: string }[]) => rows[0]);

    const thisStore = () => findOne(eq(customers.storeId, storeId));
    const existing =
      (await thisStore()) ?? (await findOne(isNull(customers.storeId)));
    if (existing) return { id: existing.id, created: false };

    const name = [firstName, lastName].filter(Boolean).join(' ');

    // Only the per-store email index can collide, if the same email was
    // saved since the lookup above.
    const [created] = await tx
      .insert(customers)
      .values({
        companyId,
        storeId,
        displayName: (name || email).slice(0, 255),
        type: 'individual',
        firstName,
        lastName,
        billingEmail: email,
        phone,
        marketingOptIn: false,
        isActive: true,
      } as any)
      .onConflictDoNothing()
      .returning({ id: customers.id })
      .execute();

    if (created) return { id: created.id, created: true };

    const raced = await thisStore();
    if (!raced) {
      throw new BadRequestException('Could not save the customer details');
    }
    return { id: raced.id, created: false };
  }

  // WhatsApp guest checkout: match by phone, then email, else create. Runs in the caller's transaction, which busts the cache.
  async findOrCreateForGuestCheckout(
    tx: db | any,
    companyId: string,
    storeId: string,
    input: { name: string; phone: string; email?: string | null },
  ): Promise<{ id: string; created: boolean }> {
    const name = input.name.trim();
    const email = input.email?.trim().toLowerCase() || null;
    const { e164: phone, matchDigits } = normalizeGuestPhone(input.phone);

    const findOne = (match: ReturnType<typeof eq>) =>
      tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            eq(customers.storeId, storeId),
            match,
          ),
        )
        .orderBy(asc(customers.createdAt))
        .limit(1)
        .execute()
        .then((rows: { id: string }[]) => rows[0]);

    const byPhone = await findOne(
      inArray(
        sql`regexp_replace(${customers.phone}, '[^0-9]', '', 'g')`,
        matchDigits,
      ),
    );
    if (byPhone) return { id: byPhone.id, created: false };

    const byEmailMatch = email
      ? sql`lower(${customers.billingEmail}) = ${email}`
      : null;
    if (byEmailMatch) {
      const byEmail = await findOne(byEmailMatch);
      if (byEmail) return { id: byEmail.id, created: false };
    }

    const [firstName, ...rest] = name.split(/\s+/);

    // Only the per-store email index can collide, if the same email was inserted since the lookup above.
    const [created] = await tx
      .insert(customers)
      .values({
        companyId,
        storeId,
        displayName: name,
        type: 'individual',
        firstName: firstName || name,
        lastName: rest.length ? rest.join(' ') : null,
        billingEmail: email,
        phone,
        marketingOptIn: false,
        isActive: true,
      } as any)
      .onConflictDoNothing()
      .returning({ id: customers.id })
      .execute();

    if (created) return { id: created.id, created: true };

    const raced = byEmailMatch ? await findOne(byEmailMatch) : undefined;
    if (!raced) {
      throw new BadRequestException('Could not save the customer details');
    }
    return { id: raced.id, created: false };
  }

  async adminCreateCustomer(
    companyId: string,
    dto: CreateCustomerInput,
    actorUserId: string | null,
  ) {
    // Email is optional: a customer can be added by name alone. With no
    // email there's nothing to log in with, so no credentials or invite.
    const loginEmail = dto.email?.trim()
      ? this.normalizeEmail(dto.email)
      : null;

    const displayName =
      dto.displayName?.trim() ||
      this.buildDisplayName(dto) ||
      dto.companyName?.trim() ||
      '';
    if (!displayName) {
      throw new BadRequestException("Enter the customer's name or email.");
    }

    // 1) check if credentials already exist for this login email
    const [existingCreds] = loginEmail
      ? await this.db
          .select({ id: customerCredentials.id })
          .from(customerCredentials)
          .where(
            and(
              eq(customerCredentials.companyId, companyId),
              eq(customerCredentials.email, loginEmail),
            ),
          )
          .execute()
      : [];

    if (existingCreds) {
      throw new BadRequestException(
        'A customer with this email already exists',
      );
    }

    // 2) generate invite token, when there's an email to invite
    // Random, and only its hash is kept. It used to be the staff 2FA token
    // (generateTempToken), which dropped the `type` and expired in an hour.
    const token = loginEmail ? randomBytes(32).toString('base64url') : null;

    // store only hash
    const inviteTokenHash = token ? await bcrypt.hash(token, 10) : null;
    const inviteExpiresAt = token
      ? new Date(Date.now() + 1000 * 60 * 60 * 24) // 24 hours
      : null;

    // 3) create customer (canonical)

    // Customer, credentials and any address go in together: a customer
    // with no credentials cannot log in and a half-written record is
    // worse than a failed create, which the merchant can simply retry.
    const customerRow = await this.db.transaction(async (trx) => {
      const [row] = await trx
        .insert(customers)
        .values({
          companyId,
          displayName,
          type: 'individual',
          storeId: dto.storeId ?? null,
          firstName: dto.firstName,
          lastName: dto.lastName,
          companyName: dto.companyName?.trim() || null,
          taxId: dto.taxId?.trim() || null,
          billingEmail: loginEmail, // optional convenience, not auth
          phone: dto.phone,
          marketingOptIn: dto.marketingOptIn ?? false,
          isActive: true,
        })
        .returning({
          id: customers.id,
          companyId: customers.companyId,
          displayName: customers.displayName,
          billingEmail: customers.billingEmail,
          firstName: customers.firstName,
          lastName: customers.lastName,
        })
        .execute();

      // 4) create credentials (invite-first: no password yet), when there's
      // an email to log in with
      if (loginEmail) {
        await trx
          .insert(customerCredentials)
          .values({
            companyId,
            customerId: row.id,
            email: loginEmail,
            passwordHash: null,
            isVerified: false,
            inviteTokenHash,
            inviteExpiresAt,
          })
          .execute();
      }

      // 5) the address, when one was given. Defaulted to both billing and
      // shipping: it is the only address this customer has, so it is what
      // every invoice and delivery has to use.
      if (dto.address) {
        await trx
          .insert(customerAddresses)
          .values({
            companyId,
            customerId: row.id,
            label: dto.address.label ?? 'Default',
            firstName: dto.address.firstName ?? dto.firstName ?? null,
            lastName: dto.address.lastName ?? dto.lastName ?? null,
            addressee: dto.address.addressee ?? null,
            companyName: dto.address.companyName ?? null,
            line1: dto.address.line1,
            line2: dto.address.line2 ?? null,
            city: dto.address.city,
            state: dto.address.state ?? null,
            postalCode: dto.address.postalCode ?? null,
            country: dto.address.country,
            phone: dto.address.phone ?? dto.phone ?? null,
            isDefaultBilling: dto.address.isDefaultBilling ?? true,
            isDefaultShipping: dto.address.isDefaultShipping ?? true,
          })
          .execute();
      }

      return row;
    });

    await this.log(companyId, actorUserId, {
      entity: 'customer',
      entityId: customerRow.id,
      action: 'admin_created',
      changes: {
        displayName: customerRow.displayName,
        loginEmail,
        billingEmail: customerRow.billingEmail ?? null,
        firstName: customerRow.firstName ?? null,
        lastName: customerRow.lastName ?? null,
        phone: dto.phone ?? null,
        marketingOptIn: dto.marketingOptIn ?? false,
        // Whether an address was written with them, so the log explains a
        // customer who arrived already deliverable.
        address: dto.address
          ? [dto.address.line1, dto.address.city, dto.address.country]
              .filter(Boolean)
              .join(', ')
          : null,
        inviteExpiresAt: inviteExpiresAt?.toISOString() ?? null,
      },
    });

    await this.cache.bumpCompanyVersion(companyId);

    // You can email the raw token (never store it in DB)
    return { customer: customerRow, inviteToken: token };
  }

  async createCustomerAddress(
    companyId: string,
    customerId: string,
    dto: CreateCustomerAddressAdminInput,
    actorUserId: string | null,
  ) {
    await this.getCustomer(companyId, customerId);

    if (dto.isDefaultBilling) {
      await this.db
        .update(customerAddresses)
        .set({ isDefaultBilling: false })
        .where(
          and(
            eq(customerAddresses.companyId, companyId),
            eq(customerAddresses.customerId, customerId),
          ),
        )
        .execute();
    }

    if (dto.isDefaultShipping) {
      await this.db
        .update(customerAddresses)
        .set({ isDefaultShipping: false })
        .where(
          and(
            eq(customerAddresses.companyId, companyId),
            eq(customerAddresses.customerId, customerId),
          ),
        )
        .execute();
    }

    const [created] = await this.db
      .insert(customerAddresses)
      .values({
        companyId,
        customerId,
        addressee: dto.addressee,
        companyName: dto.companyName,
        label: dto.label,
        firstName: dto.firstName,
        lastName: dto.lastName,
        line1: dto.line1,
        line2: dto.line2,
        city: dto.city,
        state: dto.state,
        postalCode: dto.postalCode,
        country: dto.country,
        phone: dto.phone,
        isDefaultBilling: dto.isDefaultBilling ?? false,
        isDefaultShipping: dto.isDefaultShipping ?? false,
      })
      .returning()
      .execute();

    await this.log(companyId, actorUserId, {
      entity: 'customer_address',
      entityId: created.id,
      action: 'admin_created',
      changes: {
        customerId,
        label: created.label ?? null,
        addressee: created.addressee ?? null,
        companyName: created.companyName ?? null,
        isDefaultBilling: created.isDefaultBilling ?? false,
        isDefaultShipping: created.isDefaultShipping ?? false,
        city: created.city ?? null,
        country: created.country ?? null,
      },
    });

    await this.cache.bumpCompanyVersion(companyId);

    return created;
  }

  async listCustomers(companyId: string, opts: ListCustomersInput) {
    const s = opts.search?.trim();

    return this.db
      .select({
        id: customers.id,
        // Was customers.firstName, so a business customer with no first name
        // showed in the customer picker by their email.
        displayName: customers.displayName,
        companyName: customers.companyName,
        firstName: customers.firstName,
        lastName: customers.lastName,
        billingEmail: customers.billingEmail,
        phone: customers.phone,
        marketingOptIn: customers.marketingOptIn,
        createdAt: customers.createdAt,
        isActive: customers.isActive,
        loginEmail: customerCredentials.email,
        isVerified: customerCredentials.isVerified,
        lastLoginAt: customerCredentials.lastLoginAt,
        orderCount: sql<number>`(
          SELECT COUNT(*) FROM orders o
          WHERE o.customer_id = ${customers.id}
            AND o.company_id = ${companyId}
            AND o.status NOT IN ('draft','cancelled','refunded')
        )`,
        totalSpendMinor: sql<number>`(
          SELECT COALESCE(SUM(CASE WHEN o.total_minor > 0 THEN o.total_minor ELSE ROUND(o.total::numeric * 100) END), 0)
          FROM orders o
          WHERE o.customer_id = ${customers.id}
            AND o.company_id = ${companyId}
            AND o.status IN ('paid','fulfilled','awaiting_dispatch','lay_buy')
        )`,
      })
      .from(customers)
      .leftJoin(
        customerCredentials,
        and(
          eq(customerCredentials.companyId, customers.companyId),
          eq(customerCredentials.customerId, customers.id),
        ),
      )
      .where(
        and(
          eq(customers.companyId, companyId),
          opts.storeId ? atStore(opts.storeId) : undefined,
          ...(opts.includeInactive ? [] : [eq(customers.isActive, true)]),
          ...(s
            ? [
                or(
                  ilike(customers.displayName, `%${s}%`),
                  ilike(customers.firstName, `%${s}%`),
                  ilike(customers.lastName, `%${s}%`),
                  ilike(customers.billingEmail, `%${s}%`),
                  ilike(customerCredentials.email, `%${s}%`),
                  ilike(customers.phone, `%${s}%`),
                  sql`EXISTS (
                  SELECT 1 FROM customer_addresses ca
                  WHERE ca.customer_id = ${customers.id}
                    AND ca.company_id = ${companyId}
                    AND (
                      ca.addressee ILIKE ${`%${s}%`}
                      OR ca.company_name ILIKE ${`%${s}%`}
                      OR ca.first_name ILIKE ${`%${s}%`}
                      OR ca.last_name ILIKE ${`%${s}%`}
                    )
                )`,
                ),
              ]
            : []),
        ),
      )
      .limit(opts.limit)
      .offset(opts.offset)
      .execute();
  }

  async getTopSpendingCustomers(
    companyId: string,
    opts: { storeId?: string; limit?: number },
  ) {
    const limit = Math.min(opts.limit ?? 10, 50);
    // Spelled out with its table: in a single-table select Drizzle renders
    // customers.id as a bare "id", which inside these subqueries means the
    // ORDER's id, so every customer came back with 0 spend and 0 orders
    // (the AI Assistant's top customers, found 2026-11-17).
    const CUSTOMER_ID_QUALIFIED = sql.raw('"customers"."id"');

    const totalSpendMinor = sql<number>`(
      SELECT COALESCE(SUM(CASE WHEN o.total_minor > 0 THEN o.total_minor ELSE ROUND(o.total::numeric * 100) END), 0)
      FROM orders o
      WHERE o.customer_id = ${CUSTOMER_ID_QUALIFIED}
        AND o.company_id = ${companyId}
        AND o.status IN ('paid','fulfilled','awaiting_dispatch','lay_buy')
    )`;

    return this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        firstName: customers.firstName,
        lastName: customers.lastName,
        billingEmail: customers.billingEmail,
        phone: customers.phone,
        orderCount: sql<number>`(
          SELECT COUNT(*) FROM orders o
          WHERE o.customer_id = ${CUSTOMER_ID_QUALIFIED}
            AND o.company_id = ${companyId}
            AND o.status NOT IN ('draft','cancelled','refunded')
        )`,
        totalSpendMinor,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, companyId),
          eq(customers.isActive, true),
          opts.storeId ? atStore(opts.storeId) : undefined,
        ),
      )
      .orderBy(sql`${totalSpendMinor} DESC`)
      .limit(limit)
      .execute();
  }

  async listPeople(companyId: string, opts: ListCustomersInput) {
    const s = opts.search?.trim();
    const limit = Number(opts.limit ?? 20);
    const offset = Number(opts.offset ?? 0);

    const includeCustomers =
      opts.type === 'all'
        ? (opts.includeCustomers ?? true)
        : opts.type === 'customer';

    const includeSubscribers =
      opts.type === 'all'
        ? (opts.includeSubscribers ?? true)
        : opts.type === 'subscriber';

    // For customer selection flows, this should use customers.storeId
    // Subscribers are separate records and should only be included when explicitly requested.
    const rows = await this.db.execute(sql`
    WITH people AS (
      ${
        includeCustomers
          ? sql`
            SELECT
              ${customers.id}::text              AS "id",
              'customer'::text                   AS "entityType",
              ${customers.storeId}::text         AS "storeId",
              ${customers.displayName}           AS "displayName",
              ${customers.firstName}             AS "firstName",
              ${customers.lastName}              AS "lastName",
              ${customers.billingEmail}          AS "email",
              ${customers.phone}                 AS "phone",
              CASE
                WHEN ${customers.marketingOptIn} THEN 'subscribed'
                ELSE 'unsubscribed'
              END                               AS "marketingStatus",
              ${customers.createdAt}             AS "createdAt",
              ${customers.isActive}              AS "isActive",
              ${customerCredentials.email}       AS "loginEmail",
              ${customerCredentials.isVerified}  AS "isVerified",
              ${customerCredentials.lastLoginAt} AS "lastLoginAt"
            FROM ${customers}
            LEFT JOIN ${customerCredentials}
              ON ${customerCredentials.companyId} = ${customers.companyId}
             AND ${customerCredentials.customerId} = ${customers.id}
            WHERE ${customers.companyId} = ${companyId}
              ${opts.storeId ? atStoreSql(opts.storeId) : sql``}
              ${opts.includeInactive ? sql`` : sql`AND ${customers.isActive} = true`}
              ${
                s
                  ? sql`
                    AND (
                      ${customers.displayName} ILIKE ${'%' + s + '%'}
                      OR ${customers.firstName} ILIKE ${'%' + s + '%'}
                      OR ${customers.lastName} ILIKE ${'%' + s + '%'}
                      OR ${customers.billingEmail} ILIKE ${'%' + s + '%'}
                      OR ${customerCredentials.email} ILIKE ${'%' + s + '%'}
                      OR ${customers.phone} ILIKE ${'%' + s + '%'}
                    )
                  `
                  : sql``
              }
          `
          : sql`
            SELECT
              NULL::text        AS "id",
              'customer'::text  AS "entityType",
              NULL::text        AS "storeId",
              NULL::text        AS "displayName",
              NULL::text        AS "firstName",
              NULL::text        AS "lastName",
              NULL::text        AS "email",
              NULL::text        AS "phone",
              NULL::text        AS "marketingStatus",
              NULL::timestamptz AS "createdAt",
              NULL::boolean     AS "isActive",
              NULL::text        AS "loginEmail",
              NULL::boolean     AS "isVerified",
              NULL::timestamptz AS "lastLoginAt"
            WHERE false
          `
      }

      ${
        /* The customers slot ALWAYS emits a SELECT (a real one, or the
           WHERE false placeholder when excluded) — so the separator is
           needed whenever the subscribers SELECT follows, not only when
           both branches are "included". */
        includeSubscribers ? sql`UNION ALL` : sql``
      }

      ${
        includeSubscribers
          ? sql`
            SELECT
              ${subscribers.id}::text            AS "id",
              'subscriber'::text                 AS "entityType",
              ${subscribers.storeId}::text       AS "storeId",
              NULL::text                         AS "displayName",
              NULL::text                         AS "firstName",
              NULL::text                         AS "lastName",
              ${subscribers.email}               AS "email",
              NULL::text                         AS "phone",
              ${subscribers.status}              AS "marketingStatus",
              ${subscribers.createdAt}           AS "createdAt",
              NULL::boolean                      AS "isActive",
              NULL::text                         AS "loginEmail",
              NULL::boolean                      AS "isVerified",
              NULL::timestamptz                  AS "lastLoginAt"
            FROM ${subscribers}
            WHERE ${subscribers.companyId} = ${companyId}
              ${opts.storeId ? sql`AND ${subscribers.storeId} = ${opts.storeId}` : sql``}
              ${
                s
                  ? sql`
                    AND (
                      ${subscribers.email} ILIKE ${'%' + s + '%'}
                    )
                  `
                  : sql``
              }
          `
          : sql``
      }
    ),
    page AS (
      SELECT *,
        COUNT(*) OVER() AS "totalCount"
      FROM people
      WHERE 1=1
        ${
          opts.marketingStatus
            ? sql`AND "marketingStatus" = ${opts.marketingStatus}`
            : sql``
        }
        ${
          opts.onlyInactive
            ? sql`AND "entityType" = 'customer' AND "isActive" = false`
            : sql``
        }
      -- id breaks ties: bulk-imported customers share a createdAt, and
      -- without it a row can show on two pages or none
      ORDER BY "createdAt" DESC NULLS LAST, "id" DESC
      LIMIT ${limit}
      OFFSET ${offset}
    ),
    -- Order stats for this page only, in one pass over the company's
    -- orders. Worked out per customer inside "people", they ran for every
    -- customer in the store (6,000+) on every page load.
    stats AS (
      SELECT o.customer_id::text AS "id",
        COUNT(*) FILTER (
          WHERE o.status NOT IN ('draft','cancelled','refunded')
        )::int AS "orderCount",
        COALESCE(SUM(CASE WHEN o.total_minor > 0 THEN o.total_minor ELSE ROUND(o.total::numeric * 100) END) FILTER (
          WHERE o.status IN ('paid','fulfilled','awaiting_dispatch','lay_buy')
        ), 0)::bigint AS "totalSpendMinor"
      FROM orders o
      WHERE o.company_id = ${companyId}
        AND o.customer_id IN (
          SELECT "id"::uuid FROM page WHERE "entityType" = 'customer'
        )
      GROUP BY o.customer_id
    )
    SELECT page.*,
      CASE WHEN page."entityType" = 'customer'
        THEN COALESCE(stats."orderCount", 0) END AS "orderCount",
      CASE WHEN page."entityType" = 'customer'
        THEN COALESCE(stats."totalSpendMinor", 0) END AS "totalSpendMinor"
    FROM page
    LEFT JOIN stats ON stats."id" = page."id"
    ORDER BY page."createdAt" DESC NULLS LAST, page."id" DESC;
  `);

    const list = Array.isArray(rows) ? rows : ((rows as any).rows ?? []);
    const count = Number((list[0] as any)?.totalCount ?? 0);
    // Strip the window-count column from each row before returning.
    const cleaned = list.map(({ totalCount: _t, ...rest }: any) => rest);

    return { rows: cleaned, count };
  }

  /**
   * Tab counts for the people list (all / customers / subscribers) — one
   * round-trip with two scalar subqueries instead of loading every row
   * client-side just to count it.
   */
  async peopleCounts(
    companyId: string,
    opts: { storeId?: string; search?: string; includeInactive?: boolean } = {},
  ) {
    const s = opts.search?.trim();

    const rows = await this.db.execute(sql`
      SELECT
        (SELECT COUNT(*)
         FROM ${customers}
         LEFT JOIN ${customerCredentials}
           ON ${customerCredentials.companyId} = ${customers.companyId}
          AND ${customerCredentials.customerId} = ${customers.id}
         WHERE ${customers.companyId} = ${companyId}
           ${opts.storeId ? atStoreSql(opts.storeId) : sql``}
           ${opts.includeInactive ? sql`` : sql`AND ${customers.isActive} = true`}
           ${
             s
               ? sql`AND (
                   ${customers.displayName} ILIKE ${'%' + s + '%'}
                   OR ${customers.firstName} ILIKE ${'%' + s + '%'}
                   OR ${customers.lastName} ILIKE ${'%' + s + '%'}
                   OR ${customers.billingEmail} ILIKE ${'%' + s + '%'}
                   OR ${customerCredentials.email} ILIKE ${'%' + s + '%'}
                   OR ${customers.phone} ILIKE ${'%' + s + '%'}
                 )`
               : sql``
           }
        )::int AS "customers",
        (SELECT COUNT(*)
         FROM ${subscribers}
         WHERE ${subscribers.companyId} = ${companyId}
           ${opts.storeId ? sql`AND ${subscribers.storeId} = ${opts.storeId}` : sql``}
           ${s ? sql`AND ${subscribers.email} ILIKE ${'%' + s + '%'}` : sql``}
        )::int AS "subscribers",
        (SELECT COUNT(*)
         FROM ${customers}
         WHERE ${customers.companyId} = ${companyId}
           AND ${customers.marketingOptIn} = true
           ${opts.storeId ? atStoreSql(opts.storeId) : sql``}
           ${opts.includeInactive ? sql`` : sql`AND ${customers.isActive} = true`}
        )::int AS "subscribedCustomers",
        (SELECT COUNT(*)
         FROM ${subscribers}
         WHERE ${subscribers.companyId} = ${companyId}
           AND ${subscribers.status} = 'subscribed'
           ${opts.storeId ? sql`AND ${subscribers.storeId} = ${opts.storeId}` : sql``}
        )::int AS "subscribedSubscribers",
        (SELECT COUNT(*)
         FROM ${customers}
         WHERE ${customers.companyId} = ${companyId}
           AND ${customers.isActive} = false
           ${opts.storeId ? atStoreSql(opts.storeId) : sql``}
        )::int AS "inactive";
    `);

    const row: any = Array.isArray(rows) ? rows[0] : (rows as any).rows?.[0];
    const customersCount = Number(row?.customers ?? 0);
    const subscribersCount = Number(row?.subscribers ?? 0);
    return {
      all: customersCount + subscribersCount,
      customers: customersCount,
      subscribers: subscribersCount,
      subscribed:
        Number(row?.subscribedCustomers ?? 0) +
        Number(row?.subscribedSubscribers ?? 0),
      inactive: Number(row?.inactive ?? 0),
    };
  }

  async getCustomer(companyId: string, customerId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['customers', 'detail', customerId, 'with-addresses'],
      async () => {
        const [customer] = await this.db
          .select({
            id: customers.id,
            companyId: customers.companyId,
            // The store whose bank accounts a store credit top-up can go into.
            storeId: customers.storeId,
            displayName: customers.displayName,
            companyName: customers.companyName,
            taxId: customers.taxId,
            billingEmail: customers.billingEmail,
            firstName: customers.firstName,
            lastName: customers.lastName,
            phone: customers.phone,
            marketingOptIn: customers.marketingOptIn,
            createdAt: customers.createdAt,
            isActive: customers.isActive,

            loginEmail: customerCredentials.email,
            isVerified: customerCredentials.isVerified,
            lastLoginAt: customerCredentials.lastLoginAt,

            orderCount: sql<number>`(
              SELECT COUNT(*) FROM orders o
              WHERE o.customer_id = ${customers.id}
                AND o.company_id = ${companyId}
                AND o.status NOT IN ('draft','cancelled','refunded')
            )`,
            totalSpendMinor: sql<number>`(
              SELECT COALESCE(SUM(CASE WHEN o.total_minor > 0 THEN o.total_minor ELSE ROUND(o.total::numeric * 100) END), 0)
              FROM orders o
              WHERE o.customer_id = ${customers.id}
                AND o.company_id = ${companyId}
                AND o.status IN ('paid','fulfilled','awaiting_dispatch','lay_buy')
            )`,
          })
          .from(customers)
          .leftJoin(
            customerCredentials,
            and(
              eq(customerCredentials.companyId, customers.companyId),
              eq(customerCredentials.customerId, customers.id),
            ),
          )
          .where(
            and(
              eq(customers.companyId, companyId),
              eq(customers.id, customerId),
            ),
          )
          .execute();

        if (!customer) throw new NotFoundException('Customer not found');

        const addresses = await this.db
          .select({
            id: customerAddresses.id,
            customerId: customerAddresses.customerId,
            label: customerAddresses.label,
            addressee: customerAddresses.addressee,
            companyName: customerAddresses.companyName,
            firstName: customerAddresses.firstName,
            lastName: customerAddresses.lastName,
            line1: customerAddresses.line1,
            line2: customerAddresses.line2,
            city: customerAddresses.city,
            state: customerAddresses.state,
            postalCode: customerAddresses.postalCode,
            country: customerAddresses.country,
            phone: customerAddresses.phone,
            isDefaultBilling: customerAddresses.isDefaultBilling,
            isDefaultShipping: customerAddresses.isDefaultShipping,
            createdAt: customerAddresses.createdAt,
            updatedAt: customerAddresses.updatedAt,
          })
          .from(customerAddresses)
          .where(
            and(
              eq(customerAddresses.companyId, companyId),
              eq(customerAddresses.customerId, customerId),
            ),
          )
          .execute();

        return {
          ...customer,
          addresses,
        };
      },
    );
  }

  async updateCustomer(
    companyId: string,
    customerId: string,
    dto: UpdateCustomerAdminInput,
    actorUserId: string | null,
  ) {
    const before = await this.getCustomer(companyId, customerId);

    const [row] = await this.db
      .update(customers)
      .set({
        // The name printed on invoices and quotes: never cleared.
        displayName: dto.displayName?.trim() || undefined,
        // undefined leaves a field alone; null (a cleared field) clears it.
        companyName: clearable(dto.companyName),
        billingEmail:
          dto.billingEmail !== undefined
            ? (dto.billingEmail?.trim().toLowerCase() ?? null)
            : undefined,
        firstName: clearable(dto.firstName),
        lastName: clearable(dto.lastName),
        phone: clearable(dto.phone),
        taxId: clearable(dto.taxId),
        marketingOptIn: dto.marketingOptIn ?? undefined,
        isActive: dto.isActive ?? undefined,
        updatedAt: new Date(),
      })
      .where(
        and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
      )
      .returning({
        id: customers.id,
        displayName: customers.displayName,
        companyName: customers.companyName,
        billingEmail: customers.billingEmail,
        firstName: customers.firstName,
        lastName: customers.lastName,
        phone: customers.phone,
        taxId: customers.taxId,
        marketingOptIn: customers.marketingOptIn,
        isActive: customers.isActive,
      })
      .execute()
      .catch((err: any) => {
        // uq_customers_company_store_billing_email
        if (err?.code === '23505' || err?.cause?.code === '23505') {
          throw new BadRequestException(
            'Another customer in this store already uses that email.',
          );
        }
        throw err;
      });

    if (!row)
      throw new NotFoundException('Customer not found or update failed');

    await this.log(companyId, actorUserId, {
      entity: 'customer',
      entityId: customerId,
      action: 'admin_updated',
      changes: {
        before: {
          displayName: before.displayName ?? null,
          companyName: before.companyName ?? null,
          taxId: before.taxId ?? null,
          billingEmail: before.billingEmail ?? null,
          firstName: before.firstName ?? null,
          lastName: before.lastName ?? null,
          phone: before.phone ?? null,
          marketingOptIn: before.marketingOptIn ?? null,
          isActive: before.isActive ?? null,
        },
        after: {
          displayName: row.displayName ?? null,
          companyName: row.companyName ?? null,
          taxId: row.taxId ?? null,
          billingEmail: row.billingEmail ?? null,
          firstName: row.firstName ?? null,
          lastName: row.lastName ?? null,
          phone: row.phone ?? null,
          marketingOptIn: row.marketingOptIn ?? null,
          isActive: row.isActive ?? null,
        },
      },
    });

    await this.cache.bumpCompanyVersion(companyId);

    return row;
  }

  async updateCustomerAddress(
    companyId: string,
    customerId: string,
    addressId: string,
    dto: UpdateCustomerAddressAdminInput,
    actorUserId: string | null,
  ) {
    await this.getCustomer(companyId, customerId);

    const [before] = await this.db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.companyId, companyId),
          eq(customerAddresses.customerId, customerId),
          eq(customerAddresses.id, addressId),
        ),
      )
      .execute();

    if (!before) throw new NotFoundException('Customer address not found');

    if (dto.isDefaultBilling === true) {
      await this.db
        .update(customerAddresses)
        .set({ isDefaultBilling: false })
        .where(
          and(
            eq(customerAddresses.companyId, companyId),
            eq(customerAddresses.customerId, customerId),
          ),
        )
        .execute();
    }

    if (dto.isDefaultShipping === true) {
      await this.db
        .update(customerAddresses)
        .set({ isDefaultShipping: false })
        .where(
          and(
            eq(customerAddresses.companyId, companyId),
            eq(customerAddresses.customerId, customerId),
          ),
        )
        .execute();
    }

    const [updated] = await this.db
      .update(customerAddresses)
      .set({
        // undefined leaves a field alone; null (a cleared field) clears it.
        // line1, city and country can't be empty, so null leaves them alone.
        label: clearable(dto.label),
        addressee: clearable(dto.addressee),
        companyName: clearable(dto.companyName),
        firstName: clearable(dto.firstName),
        lastName: clearable(dto.lastName),
        line1: dto.line1 ?? undefined,
        line2: clearable(dto.line2),
        city: dto.city ?? undefined,
        state: clearable(dto.state),
        postalCode: clearable(dto.postalCode),
        country: dto.country ?? undefined,
        phone: clearable(dto.phone),
        isDefaultBilling: dto.isDefaultBilling ?? undefined,
        isDefaultShipping: dto.isDefaultShipping ?? undefined,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(customerAddresses.companyId, companyId),
          eq(customerAddresses.customerId, customerId),
          eq(customerAddresses.id, addressId),
        ),
      )
      .returning()
      .execute();

    if (!updated) {
      throw new NotFoundException(
        'Customer address not found or update failed',
      );
    }

    await this.log(companyId, actorUserId, {
      entity: 'customer_address',
      entityId: addressId,
      action: 'admin_updated',
      changes: {
        customerId,
        before: {
          label: before.label ?? null,
          firstName: before.firstName ?? null,
          lastName: before.lastName ?? null,
          line1: before.line1 ?? null,
          line2: before.line2 ?? null,
          city: before.city ?? null,
          state: before.state ?? null,
          postalCode: before.postalCode ?? null,
          country: before.country ?? null,
          phone: before.phone ?? null,
          isDefaultBilling: before.isDefaultBilling ?? false,
          isDefaultShipping: before.isDefaultShipping ?? false,
        },
        after: {
          label: updated.label ?? null,
          firstName: updated.firstName ?? null,
          lastName: updated.lastName ?? null,
          line1: updated.line1 ?? null,
          line2: updated.line2 ?? null,
          city: updated.city ?? null,
          state: updated.state ?? null,
          postalCode: updated.postalCode ?? null,
          country: updated.country ?? null,
          phone: updated.phone ?? null,
          isDefaultBilling: updated.isDefaultBilling ?? false,
          isDefaultShipping: updated.isDefaultShipping ?? false,
        },
      },
    });

    await this.cache.bumpCompanyVersion(companyId);

    return updated;
  }
}
