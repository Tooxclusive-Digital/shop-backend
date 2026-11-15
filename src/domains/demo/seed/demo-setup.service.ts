import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companyRoles,
  stores,
  storefrontThemes,
  subscriptionAddons,
  users,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import {
  PLUGIN_KEYS,
  PLUGIN_REGISTRY,
} from 'src/domains/company-settings/plugins.registry';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { PaymentMethodType } from 'src/domains/billing/payment/inputs';
import { TaxService } from 'src/domains/billing/tax/tax.service';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import { CompanyBankAccountsService } from 'src/domains/billing/company-bank-accounts/company-bank-accounts.service';
import { QuoteBrandingService } from 'src/domains/commerce/quote/quote-branding.service';
import { InvoiceTemplatesService } from 'src/domains/billing/invoice/invoice-templates/invoice-templates.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { InvitationsService } from 'src/domains/auth/services/invitations.service';
import { StorefrontOverrideService } from 'src/domains/storefront-config/services/storefront-override.service';
import { ExpenseLookupsService } from 'src/domains/expenses/expense-lookups.service';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { PipelineService } from 'src/domains/pipeline/pipeline.service';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { ITURA_LOGO_PNG, ITURA_MARK_PNG } from './itura-logo';
import {
  DEMO_CUSTOMERS,
  DEMO_TEAM,
  DemoCustomer,
  demoEmail,
  demoPhone,
} from './itura-people';
import { DEMO_STORE_DOMAIN } from './demo-store-domain';

export type DemoCtx = {
  companyId: string;
  storeId: string;
  owner: User;
  ikejaId: string;
  lekkiId: string;
};

export type DemoCategory = { id: string; slug: string; photo: string | null };

export type DemoCustomerRef = DemoCustomer & {
  id: string;
  email: string;
  phone: string;
  name: string;
};

const STORE_EMAIL = 'hello@itura.example';
const STORE_ADDRESS = '22 Admiralty Way, Lekki Phase 1, Lagos';
const STORE_PHONE = '+234 700 000 0100';

/**
 * Everything a merchant sets up before (and soon after) they start
 * selling, done for Ìtura through the same services as the admin's
 * settings pages (docs/demo/plan.md): the setup checklist (payments,
 * website, shipping, tax, checkout, team), plugins, logo and branding,
 * the bank account on invoices, loyalty, and the expense categories.
 */
@Injectable()
export class DemoSetupService {
  private readonly logger = new Logger(DemoSetupService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly settings: CompanySettingsService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly taxes: TaxService,
    private readonly shipping: ShippingOptionsService,
    private readonly bankAccounts: CompanyBankAccountsService,
    private readonly quoteBranding: QuoteBrandingService,
    private readonly invoiceTemplates: InvoiceTemplatesService,
    private readonly loyalty: LoyaltyService,
    private readonly stores: StoresService,
    private readonly invitations: InvitationsService,
    private readonly overrides: StorefrontOverrideService,
    private readonly expenseLookups: ExpenseLookupsService,
    private readonly customers: AdminCustomersService,
    private readonly pipelines: PipelineService,
    private readonly permissions: PermissionsService,
    private readonly discounts: DiscountCodesService,
  ) {}

  /**
   * Store email and logos. The wordmark goes up first, for the invoices and
   * the website (the URL returned); the store's own logo is then the square
   * mark, as the app and the dashboard show it small and square. Replacing
   * a store logo leaves the old file in place, so the wordmark's URL holds.
   */
  async storeDetails(ctx: DemoCtx): Promise<string | null> {
    try {
      const store = (await this.stores.updateStore(ctx.companyId, ctx.storeId, {
        storeEmail: STORE_EMAIL,
        base64Image: ITURA_LOGO_PNG,
        imageAltText: 'Ìtura',
      })) as { imageUrl?: string | null } | undefined;
      await this.stores.updateStore(ctx.companyId, ctx.storeId, {
        base64Image: ITURA_MARK_PNG,
        imageAltText: 'Ìtura',
      });
      return store?.imageUrl ?? null;
    } catch (err) {
      // Without storage (a local run, or S3 down at 3am) the logo goes in
      // as an inline image instead, so Ìtura is never without one.
      this.logger.warn(
        `Demo setup: logo upload failed, using it inline: ${(err as Error).message}`,
      );
      await this.stores.updateStore(ctx.companyId, ctx.storeId, {
        storeEmail: STORE_EMAIL,
      });
      await this.db
        .update(stores)
        .set({ imageUrl: ITURA_MARK_PNG, imageAltText: 'Ìtura' })
        .where(eq(stores.id, ctx.storeId))
        .execute();
      return ITURA_LOGO_PNG;
    }
  }

  /**
   * Every plugin on. Follow-ups is a paid add-on, so the demo gets a free
   * add-on row for it first, as the support app grants one.
   */
  async plugins(ctx: DemoCtx) {
    const addonPlugins = PLUGIN_KEYS.filter(
      (k) => PLUGIN_REGISTRY[k].requiresAddon,
    );
    if (addonPlugins.length) {
      const today = new Date().toISOString().slice(0, 10);
      const later = new Date(Date.now() + 2 * 365 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await this.db
        .insert(subscriptionAddons)
        .values(
          addonPlugins.map((plugin) => ({
            companyId: ctx.companyId,
            description: `${PLUGIN_REGISTRY[plugin].label} (public demo)`,
            amountNGN: 0,
            startsAt: today,
            endsAt: later,
            note: 'Granted to the public demo store, never billed.',
            grantsPlugin: plugin,
          })),
        )
        .execute();
    }
    for (const key of PLUGIN_KEYS) {
      await this.settings.setPlugin(ctx.companyId, key, true);
    }
  }

  /** Cash and card at the till, bank transfer for orders. */
  async payments(ctx: DemoCtx) {
    await this.paymentMethods.upsertBankTransfer(ctx.companyId, {
      storeId: ctx.storeId,
      enabled: true,
      config: {
        accountName: 'Ìtura Lifestyle Ltd',
        accountNumber: '0000000000',
        bankName: 'Demo Bank',
        instructions:
          'Use your order number as the transfer reference. We ship once it lands.',
      },
    });
    for (const method of [PaymentMethodType.cash, PaymentMethodType.pos]) {
      await this.paymentMethods.toggle(ctx.companyId, {
        storeId: ctx.storeId,
        method,
        enabled: true,
      });
    }
    await this.bankAccounts.create(
      ctx.companyId,
      {
        label: 'Main account',
        storeId: ctx.storeId,
        bankName: 'Demo Bank',
        accountName: 'Ìtura Lifestyle Ltd',
        accountNumber: '0000000000',
        usableForInvoice: true,
        usableForCheckout: true,
        instructions: 'Use the invoice number as the transfer reference.',
      },
      { id: ctx.owner.id },
    );
  }

  /** VAT set up, not charged: Ìtura is under the registration threshold. */
  async tax(ctx: DemoCtx) {
    await this.taxes.create(ctx.owner, {
      storeId: ctx.storeId,
      name: 'VAT',
      code: 'VAT',
      rateBps: 750,
      isInclusive: false,
      isDefault: true,
      isActive: true,
      applyToWebsite: false,
      applyToPos: false,
    });
  }

  async shippingOptions(
    ctx: DemoCtx,
  ): Promise<{ lagos: string | null; nationwide: string | null }> {
    const lagos = (await this.shipping.create(ctx.companyId, ctx.storeId, {
      storeId: ctx.storeId,
      name: 'Lagos delivery (1–2 days)',
      countryCode: 'NG',
      states: ['Lagos'],
      pricingMode: 'flat',
      price: 3500,
      freeShippingThreshold: 150000,
      isActive: true,
      sortOrder: 1,
    })) as { id?: string } | undefined;
    const nationwide = (await this.shipping.create(ctx.companyId, ctx.storeId, {
      storeId: ctx.storeId,
      name: 'Nationwide courier (3–5 days)',
      countryCode: 'NG',
      states: [],
      pricingMode: 'weight',
      weightTiers: [
        { maxWeightKg: 2, amount: 6500 },
        { maxWeightKg: 5, amount: 9500 },
        { maxWeightKg: 20, amount: 18000 },
        { maxWeightKg: null, amount: 45000 },
      ],
      isActive: true,
      sortOrder: 2,
    })) as { id?: string } | undefined;
    return { lagos: lagos?.id ?? null, nationwide: nationwide?.id ?? null };
  }

  /**
   * The Follow-ups board, from the home furnishings template: the stages
   * a hotel or designer order moves through, Enquiry to Delivered.
   */
  async pipeline(
    ctx: DemoCtx,
  ): Promise<{ id: string; stages: { id: string; name: string }[] } | null> {
    const board = (await this.pipelines.setupFromTemplate(
      {
        id: ctx.owner.id,
        companyId: ctx.companyId,
        permissions: ctx.owner.permissions,
      },
      ctx.storeId,
      'home_furnishings',
      ctx.owner,
    )) as {
      pipelineId: string | null;
      stages: { id: string; name: string }[];
    };
    return board.pipelineId
      ? { id: board.pipelineId, stages: board.stages }
      : null;
  }

  async branding(ctx: DemoCtx, logoUrl: string | null) {
    await this.invoiceTemplates.upsertCompanyBranding(ctx.owner, {
      storeId: ctx.storeId,
      logoUrl,
      primaryColor: '#B5532E',
      supplierName: 'Ìtura Lifestyle Ltd',
      supplierAddress: STORE_ADDRESS,
      supplierEmail: STORE_EMAIL,
      supplierPhone: STORE_PHONE,
      footerNote: 'Thank you for shopping with Ìtura. Made in Lagos.',
    });
    await this.quoteBranding.upsertBranding(ctx.companyId, {
      storeId: ctx.storeId,
      footerNote:
        'Prices hold for 14 days. Furniture is made to order: about 3 weeks.',
    });
  }

  async loyaltyProgramme(ctx: DemoCtx) {
    await this.loyalty.upsertSettings(ctx.companyId, {
      enabled: true,
      earnRate: 1,
      earnAmount: 1000,
    });
  }

  /**
   * The team, through the real invite: each invite is accepted as its
   * link would be, then given a random password (an accepted invite
   * starts on a shared default one).
   */
  async team(ctx: DemoCtx): Promise<Record<string, User>> {
    const roles = await this.db
      .select({ id: companyRoles.id, name: companyRoles.name })
      .from(companyRoles)
      .where(eq(companyRoles.companyId, ctx.companyId))
      .execute();
    const roleId = new Map(roles.map((r) => [r.name, r.id]));

    const out: Record<string, User> = {};
    for (const m of DEMO_TEAM) {
      const home =
        m.home === 'lekki'
          ? ctx.lekkiId
          : m.home === 'ikeja'
            ? ctx.ikejaId
            : null;
      const { inviteLink } = await this.invitations.inviteUser(
        {
          email: m.email,
          name: m.name,
          companyRoleId: roleId.get(m.role),
          storeIds: [ctx.storeId],
          ...(home ? { locationIds: [home], homeLocationId: home } : {}),
        },
        ctx.owner,
      );
      const token = inviteLink.slice(inviteLink.lastIndexOf('/') + 1);
      await this.invitations.verifyInvite(token);

      const password = await bcrypt.hash(
        randomBytes(24).toString('base64url'),
        10,
      );
      const [row] = await this.db
        .update(users)
        .set({ password })
        .where(
          and(eq(users.companyId, ctx.companyId), eq(users.email, m.email)),
        )
        .returning({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .execute();
      out[m.email] = {
        ...ctx.owner,
        id: row.id,
        email: m.email,
        role: m.role,
        firstName: row.firstName ?? '',
        lastName: row.lastName ?? '',
        // Their own role's permissions, as their login would have.
        permissions:
          await this.permissions.getEffectivePermissionsForCurrentUser(row.id),
      };
    }
    await this.settings.markOnboardingStep(
      ctx.companyId,
      'team_invite_complete',
    );
    return out;
  }

  /**
   * The website: Venam, with Ìtura's own words, logo and photos in place
   * of the theme's samples, then published as a merchant would.
   */
  async website(
    ctx: DemoCtx,
    logoUrl: string | null,
    heroPhoto: string | null,
    categories: { name: string; slug: string; photo: string | null }[],
  ) {
    const [venam] = await this.db
      .select({ id: storefrontThemes.id })
      .from(storefrontThemes)
      .where(eq(storefrontThemes.key, 'venam'))
      .limit(1)
      .execute();

    // The website only takes a hosted logo, not the inline fallback.
    const webLogo = logoUrl && /^https?:\/\//.test(logoUrl) ? logoUrl : null;

    await this.overrides.upsertOverride(ctx.companyId, ctx.storeId, {
      status: 'draft',
      ...(venam ? { themeId: venam.id } : {}),
      ...(webLogo ? { theme: { assets: { logoUrl: webLogo } } } : {}),
      // Blog in the menu: Ìtura writes one.
      ui: { headerMenu: { blog: true, about: true, contact: true } },
      seo: {
        title: 'Ìtura | Clothing and home, made in Lagos',
        siteName: 'Ìtura',
        description:
          'Ankara, adire and linen for women and men, loungewear, and pieces for the home. Made in Lagos, delivered across Nigeria.',
        canonicalBaseUrl: `https://${DEMO_STORE_DOMAIN}`,
        ...(heroPhoto ? { ogImage: { alt: 'Ìtura', url: heroPhoto } } : {}),
      },
      footer: {
        brand: {
          blurb:
            'Clothing and home pieces, made in Lagos and made to be lived in. Visit the Lekki shop or order online.',
          ...(webLogo ? { logoUrl: webLogo } : {}),
        },
        contacts: {
          title: 'Contact',
          lines: [
            STORE_PHONE,
            'Mon – Sat, 10am – 7pm',
            STORE_EMAIL,
            STORE_ADDRESS,
          ],
        },
      },
      pages: {
        home: {
          hero: {
            enabled: true,
            variant: 'V2',
            layout: { align: 'center' },
            overlay: {
              className:
                'bg-gradient-to-t from-black/50 via-black/40 to-black/10',
            },
            ...(heroPhoto
              ? { image: { src: heroPhoto, alt: 'New in at Ìtura' } }
              : {}),
            content: {
              eyebrow: 'New in',
              heading: 'Made in Lagos, made to be lived in',
              description:
                'Ankara, adire and linen for every day, and the pieces that make a home feel like yours.',
              cta: { label: 'Shop women', href: '/collections/women' },
            },
            bottomStrip: {
              enabled: true,
              text: 'Free Lagos delivery over ₦150,000 • Lekki shop open daily • Made in Nigeria',
              className: 'bg-primary text-primary-foreground',
            },
          },
          sections: [
            {
              type: 'topCategories',
              title: 'Shop by category',
              subtitle: 'From the rail to the living room.',
              categories: categories
                .filter((c) => c.photo)
                .map((c) => ({
                  alt: c.name,
                  src: c.photo,
                  href: `/collections/${c.slug}`,
                })),
            },
            {
              type: 'latestProducts',
              limit: 6,
              title: 'New in',
              enabled: true,
              subtitle: 'Just landed in Lekki and online.',
            },
            {
              type: 'bestSellersProducts',
              limit: 6,
              title: 'Best sellers',
              layout: { sectionClassName: 'w-[95%] mx-auto py-8' },
              enabled: true,
              subtitle: 'What Lagos is wearing this month.',
              windowDays: 30,
            },
            {
              type: 'onSaleProducts',
              limit: 6,
              title: 'On sale',
              layout: { sectionClassName: 'w-[95%] mx-auto py-8' },
              enabled: true,
              subtitle: 'While stock lasts.',
            },
          ],
        },
      },
    });
    await this.overrides.publishDraft(ctx.companyId, ctx.storeId);
    await this.settings.markOnboardingStep(
      ctx.companyId,
      'checkout_review_complete',
    );
  }

  /** Codes the shop keeps running; seasonal ones come with the history. */
  async discountCodes(ctx: DemoCtx) {
    const actor = { id: ctx.owner.id };
    await this.discounts.create(
      ctx.companyId,
      ctx.storeId,
      {
        code: 'WELCOME10',
        description: '10% off a first order on the website',
        type: 'percentage',
        value: 10,
        eligibility: 'first_time_customer',
        usageLimitPerCustomer: 1,
        isActive: true,
      },
      actor,
    );
    await this.discounts.create(
      ctx.companyId,
      ctx.storeId,
      {
        code: 'FREESHIPNG',
        description:
          'Free delivery anywhere in Nigeria on orders over ₦120,000',
        type: 'free_shipping',
        minimumPurchaseAmount: 120000,
        isActive: true,
      },
      actor,
    );
    await this.discounts.create(
      ctx.companyId,
      ctx.storeId,
      {
        code: 'LEKKI5K',
        description: '₦5,000 off ₦50,000 or more, for Lekki shop regulars',
        type: 'fixed',
        value: 5000,
        currency: 'NGN',
        minimumPurchaseAmount: 50000,
        usageLimitTotal: 200,
        isActive: true,
      },
      actor,
    );
  }

  async expenseCategories(ctx: DemoCtx): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const name of [
      'Rent',
      'Salaries',
      'Delivery',
      'Fuel and power',
      'Marketing',
      'Packaging',
    ]) {
      const c = (await this.expenseLookups.createCategory(ctx.companyId, {
        name,
      })) as { id: string };
      out.set(name, c.id);
    }
    return out;
  }

  async addCustomers(
    ctx: DemoCtx,
    people: DemoCustomer[] = DEMO_CUSTOMERS,
  ): Promise<DemoCustomerRef[]> {
    const out: DemoCustomerRef[] = [];
    for (const c of people) {
      const index = DEMO_CUSTOMERS.indexOf(c) + 1;
      const email = demoEmail(c);
      const phone = demoPhone(index);
      const created = (await this.customers.adminCreateCustomer(
        ctx.companyId,
        {
          storeId: ctx.storeId,
          email,
          firstName: c.firstName,
          lastName: c.lastName,
          phone,
          ...(c.companyName
            ? { companyName: c.companyName, displayName: c.companyName }
            : {}),
          marketingOptIn: index % 3 !== 0,
          address: {
            line1: c.line1,
            city: c.city,
            state: c.state,
            country: 'Nigeria',
            phone,
            isDefaultBilling: true,
            isDefaultShipping: true,
          },
        },
        ctx.owner.id,
      )) as { id?: string; customer?: { id: string } };
      const id = created.id ?? created.customer?.id;
      if (!id) throw new Error(`Demo setup: no id for customer ${email}`);
      out.push({
        ...c,
        id,
        email,
        phone,
        name: c.companyName ?? `${c.firstName} ${c.lastName}`,
      });
    }
    return out;
  }
}
