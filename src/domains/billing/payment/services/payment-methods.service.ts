import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { isValidPhoneNumber } from 'libphonenumber-js';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  paymentMethods,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { PaystackSubaccountsService } from './paystack-subaccounts.service';
import { stripeCanCharge } from './stripe-connect.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import {
  PaymentMethodType,
  ToggleStorePaymentMethodInput,
  UpsertBankTransferConfigInput,
  UpsertGatewayConfigInput,
  UpsertWhatsAppConfigInput,
} from '../inputs';

@Injectable()
export class PaymentMethodsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly companySettings: CompanySettingsService,
    private readonly subaccounts: PaystackSubaccountsService,
  ) {}

  private assertGatewayProvider(dto: {
    method: PaymentMethodType;
    provider?: any;
  }) {
    if (dto.method === PaymentMethodType.gateway && !dto.provider) {
      throw new BadRequestException('provider is required when method=gateway');
    }
  }

  async listStoreMethods(companyId: string, storeId: string) {
    // validate store scope
    const [st] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .execute();

    if (!st) throw new NotFoundException('Store not found');

    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, storeId),
        ),
      )
      .execute();

    return rows;
  }

  /**
   * Storefront-safe: returns only what's needed at checkout (no secrets).
   */
  async getCheckoutMethods(companyId: string, storeId: string) {
    const rows = await this.listStoreMethods(companyId, storeId);

    // A Paystack row on the subaccount model can be enabled but not yet
    // usable: without settlement details there is no subaccount, so Paystack
    // has nowhere to send the merchant's share and the charge would fail at
    // the till. Offering it anyway sends a customer into a dead end, so it's
    // filtered out here rather than failing later.
    const usesSubaccount = await this.subaccounts.usesSubaccount(companyId);
    const payoutSubaccount = usesSubaccount
      ? await this.subaccounts.getSubaccountCode(companyId)
      : null;

    // The account shown to a customer paying by transfer. Store-specific
    // accounts win over company-wide ones, so a merchant running two stores
    // can point each at its own bank account; sortOrder breaks ties.
    const [checkoutAccount] = await this.db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.usableForCheckout, true),
          or(eq(bankAccounts.storeId, storeId), isNull(bankAccounts.storeId)),
        ),
      )
      .orderBy(asc(bankAccounts.storeId), asc(bankAccounts.sortOrder))
      .limit(1)
      .execute();

    const gateway = rows
      .filter((r: any) => r.method === 'gateway' && r.isEnabled)
      .filter((r: any) => {
        // Same rule as the charge path (StripeService.getClient): a row
        // can be switched on without a connected account — one left over
        // from the old API-key setup is — and offering it here sent the
        // customer to a payment that was always going to be refused.
        if (r.provider === 'stripe') return stripeCanCharge(r.config);
        if (r.provider !== 'paystack' || !usesSubaccount) return true;
        return !!payoutSubaccount;
      })
      .map((r: any) => ({
        method: 'gateway',
        provider: r.provider,
        publicConfig: this.pickPublicGatewayConfig(r.provider, r.config),
      }));

    const bankTransfer = rows.find((r: any) => r.method === 'bank_transfer');
    const cash = rows.find((r: any) => r.method === 'cash'); // ✅ add this
    const whatsapp = rows.find((r: any) => r.method === 'whatsapp');

    return {
      storeId,
      methods: [
        ...gateway,
        ...(bankTransfer?.isEnabled
          ? [
              {
                method: 'bank_transfer',
                // From bank_accounts, the single record of a merchant's bank
                // details. payment_methods.config used to hold a second copy,
                // which drifted from the one on invoices with nothing to warn
                // anyone — a customer could be shown an account the merchant
                // had already replaced.
                bankDetails: checkoutAccount
                  ? {
                      accountName: checkoutAccount.accountName,
                      accountNumber: checkoutAccount.accountNumber,
                      bankName: checkoutAccount.bankName,
                      // Carried through for the booking deposit email: a UK
                      // customer can't transfer without it.
                      sortCode: checkoutAccount.sortCode,
                      instructions: checkoutAccount.instructions,
                      requireProof: checkoutAccount.requireProof,
                    }
                  : null,
              },
            ]
          : []),

        ...(cash?.isEnabled
          ? [
              {
                method: 'cash',
                // optional public config (label, note)
                note:
                  (cash.config as any)?.note ??
                  'Pay with cash on delivery/pickup.',
              },
            ]
          : []),

        // Never expose the merchant's actual phone number to the storefront —
        // it's only needed server-side to build the wa.me link on checkout
        // completion, so we just flag availability here.
        ...(whatsapp?.isEnabled
          ? [{ method: 'whatsapp', available: true }]
          : []),
      ],
    };
  }

  private pickPublicGatewayConfig(provider: string, config: any) {
    if (!config) return null;
    if (provider === 'paystack') {
      // never return secret keys to storefront
      return {
        publicKey: config.publicKey ?? null,
        channels: config.channels ?? null,
      };
    }
    if (provider === 'stripe') {
      return {
        publishableKey: config.publishableKey ?? null,
      };
    }
    return null;
  }

  async toggle(companyId: string, dto: ToggleStorePaymentMethodInput) {
    this.assertGatewayProvider(dto);

    const provider =
      dto.method === PaymentMethodType.gateway ? dto.provider! : null;

    // upsert toggle row (keep config intact)
    const existing = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, dto.storeId),
          eq(paymentMethods.method, dto.method as any),
          provider
            ? eq(paymentMethods.provider, provider as any)
            : (sql`${paymentMethods.provider} IS NULL` as any),
        ),
      )
      .limit(1)
      .execute();

    // Hard gate: WhatsApp checkout can't be enabled without a valid saved
    // number, even via this generic toggle path (upsertWhatsApp enforces
    // it too, but a merchant could save the number disabled, then flip
    // the switch through this endpoint instead).
    if (dto.enabled && dto.method === PaymentMethodType.whatsapp) {
      const phoneNumber = (existing?.[0]?.config as any)?.phoneNumber;
      if (!isValidPhoneNumber(phoneNumber ?? '')) {
        throw new BadRequestException(
          'A valid phone number is required to enable WhatsApp checkout.',
        );
      }
    }

    if (existing?.[0]) {
      const [updated] = await this.db
        .update(paymentMethods)
        .set({
          isEnabled: dto.enabled,
          status: dto.enabled === true ? 'connected' : 'disconnected',
          updatedAt: new Date(),
        } as any)
        .where(eq(paymentMethods.id, existing[0].id))
        .returning()
        .execute();

      if (dto.enabled) {
        await this.companySettings.markOnboardingStep(
          companyId,
          'payment_setup_complete',
          true,
        );
      }

      return updated;
    }

    const [created] = await this.db
      .insert(paymentMethods)
      .values({
        companyId,
        storeId: dto.storeId,
        method: dto.method as any,
        provider: provider as any,
        isEnabled: dto.enabled,
        status: dto.enabled === true ? 'connected' : 'disconnected',
        config: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any)
      .returning()
      .execute();

    if (dto.enabled) {
      await this.companySettings.markOnboardingStep(
        companyId,
        'payment_setup_complete',
        true,
      );
    }

    return created;
  }

  async upsertGateway(companyId: string, dto: UpsertGatewayConfigInput) {
    const method = PaymentMethodType.gateway;

    // read existing
    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, dto.storeId),
          eq(paymentMethods.method, method as any),
          eq(paymentMethods.provider, dto.provider as any),
        ),
      )
      .limit(1)
      .execute();

    const existing = rows?.[0] ?? null;

    const nextConfig = dto.config ?? (existing?.config as any) ?? null;

    let result;

    if (existing) {
      const [updated] = await this.db
        .update(paymentMethods)
        .set({
          isEnabled: dto.enabled,
          status: dto.enabled === true ? 'connected' : 'disconnected',
          config: nextConfig,
          updatedAt: new Date(),
        } as any)
        .where(eq(paymentMethods.id, existing.id))
        .returning()
        .execute();

      result = updated;
    } else {
      const [created] = await this.db
        .insert(paymentMethods)
        .values({
          companyId,
          storeId: dto.storeId,
          method: method as any,
          provider: dto.provider as any,
          isEnabled: dto.enabled,
          config: nextConfig,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .returning()
        .execute();

      result = created;
    }

    await this.companySettings.markOnboardingStep(
      companyId,
      'payment_setup_complete',
      true,
    );

    return result;
  }

  async upsertBankTransfer(
    companyId: string,
    dto: UpsertBankTransferConfigInput,
  ) {
    const method = PaymentMethodType.bank_transfer;

    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, dto.storeId),
          eq(paymentMethods.method, method as any),
          sql`${paymentMethods.provider} IS NULL` as any,
        ),
      )
      .limit(1)
      .execute();

    const existing = rows?.[0] ?? null;

    // Kept on top of the existing config, so saving the method (or just
    // toggling it) doesn't wipe the stock-hold setting. holdHours is read
    // at checkout — see CheckoutService.stockHoldExpiresAt.
    const prevConfig = (existing?.config ?? {}) as Record<string, any>;
    const nextConfig: Record<string, any> = {
      ...prevConfig,
      bankDetails: dto.config,
    };
    if (dto.holdHours !== undefined) nextConfig.holdHours = dto.holdHours;

    let result;

    if (existing) {
      const [updated] = await this.db
        .update(paymentMethods)
        .set({
          isEnabled: dto.enabled,
          config: nextConfig,
          updatedAt: new Date(),
        } as any)
        .where(eq(paymentMethods.id, existing.id))
        .returning()
        .execute();

      result = updated;
    } else {
      const [created] = await this.db
        .insert(paymentMethods)
        .values({
          companyId,
          storeId: dto.storeId,
          method: method as any,
          provider: null,
          isEnabled: dto.enabled,
          config: nextConfig,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .returning()
        .execute();

      result = created;
    }

    await this.companySettings.markOnboardingStep(
      companyId,
      'payment_setup_complete',
      true,
    );

    return result;
  }

  async upsertWhatsApp(companyId: string, dto: UpsertWhatsAppConfigInput) {
    const method = PaymentMethodType.whatsapp;

    const phoneNumber = dto.config?.phoneNumber?.trim();

    // Hard gate: cannot enable WhatsApp checkout without a valid number.
    // (Saving a number while disabled is still allowed, so a merchant can
    // fill the field in before flipping the toggle on.)
    if (dto.enabled && !isValidPhoneNumber(phoneNumber ?? '')) {
      throw new BadRequestException(
        'A valid phone number is required to enable WhatsApp checkout.',
      );
    }

    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, dto.storeId),
          eq(paymentMethods.method, method as any),
          sql`${paymentMethods.provider} IS NULL` as any,
        ),
      )
      .limit(1)
      .execute();

    const existing = rows?.[0] ?? null;

    const nextConfig = { phoneNumber: phoneNumber ?? null };

    let result;

    if (existing) {
      const [updated] = await this.db
        .update(paymentMethods)
        .set({
          isEnabled: dto.enabled,
          status: dto.enabled === true ? 'connected' : 'disconnected',
          config: nextConfig,
          updatedAt: new Date(),
        } as any)
        .where(eq(paymentMethods.id, existing.id))
        .returning()
        .execute();

      result = updated;
    } else {
      const [created] = await this.db
        .insert(paymentMethods)
        .values({
          companyId,
          storeId: dto.storeId,
          method: method as any,
          provider: null,
          isEnabled: dto.enabled,
          status: dto.enabled === true ? 'connected' : 'disconnected',
          config: nextConfig,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .returning()
        .execute();

      result = created;
    }

    if (dto.enabled) {
      await this.companySettings.markOnboardingStep(
        companyId,
        'payment_setup_complete',
        true,
      );
    }

    return result;
  }
}
