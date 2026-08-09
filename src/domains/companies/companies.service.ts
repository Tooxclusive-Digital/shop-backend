// src/domains/companies/companies.service.ts
import {
  Injectable,
  Inject,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, users } from 'src/infrastructure/drizzle/schema';
import { PermissionsService } from '../iam/permissions/permissions.service';
import { CompanySettingsService } from '../company-settings/company-settings.service';
import { VerificationService, TokenGeneratorService } from '../auth/services';
import { SessionsService } from '../auth/services/sessions.service';
import { CreateCompanyInput } from './input/create-company.type';
import { UpdateCompanyInput } from './input/update-company.type';
import { currencyForCountry } from './utils/country-currency';
import { InvoiceService } from '../billing/invoice/invoice.service';
import { ManualOrdersService } from '../commerce/orders/manual-orders.service';
import { CompanySubscriptionsService } from '../subscriptions/services/company-subscriptions.service';
import { OnboardingDripService } from 'src/domains/notification/email/services/onboarding-drip.service';
import { NewSignupAdminNotificationService } from 'src/domains/notification/email/services/new-signup.service';

@Injectable()
export class CompaniesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly verificationService: VerificationService,
    private readonly tokenGenerator: TokenGeneratorService,
    private readonly sessions: SessionsService,
    private readonly permissionService: PermissionsService,
    private readonly companySettingsService: CompanySettingsService,
    private readonly invoiceService: InvoiceService,
    private readonly manualOrdersService: ManualOrdersService,
    private readonly subscriptions: CompanySubscriptionsService, // ← add
    private readonly onboardingDrip: OnboardingDripService,
    private readonly newSignupAdmin: NewSignupAdminNotificationService,
  ) {}

  // ── Helpers ───────────────────────────────────────────────
  private async checkCompanySlugAvailable(
    slug: string,
    companyIdToIgnore?: string,
  ): Promise<void> {
    const existing = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.slug, slug.toLowerCase()))
      .execute();

    const conflict = existing.find((c) => c.id !== companyIdToIgnore);

    if (conflict) {
      throw new BadRequestException('Company slug is already in use.');
    }
  }

  private async checkUserNotExists(email: string): Promise<void> {
    const [existingUser] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1)
      .execute();

    if (existingUser) {
      throw new BadRequestException('User already exists.');
    }
  }

  private async createCompany(dto: CreateCompanyInput) {
    const [company] = await this.db
      .insert(companies)
      .values({
        name: dto.companyName,
        country: dto.country,
        slug: dto.slug.toLowerCase(),
        defaultCurrency: currencyForCountry(dto.country),
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // 14 days
      })
      .returning()
      .execute();

    if (!company) {
      throw new BadRequestException('Company creation failed.');
    }

    return company;
  }

  private async createUserAndBootstrapCompany(
    trx: db,
    company: { id: string; name: string },
    dto: CreateCompanyInput,
  ) {
    const hashedPassword = await bcrypt.hash(dto.password, 10);

    const roles = await this.permissionService.createDefaultRoles(company.id);

    const role =
      roles.find((r) => r.name === dto.role) ??
      roles.find((r) => r.name.toLowerCase() === 'owner');

    if (!role) {
      throw new BadRequestException(
        'No valid default role found for this company.',
      );
    }

    const [user] = await trx
      .insert(users)
      .values({
        email: dto.email.toLowerCase(),
        firstName: dto.firstName,
        lastName: dto.lastName,
        password: hashedPassword,
        companyId: company.id,
        companyRoleId: role.id,
        allowMarketingEmails: dto.allowMarketingEmails ?? false,
      })
      .returning({
        id: users.id,
        email: users.email,
        companyId: users.companyId,
      })
      .execute();

    if (!user) {
      throw new BadRequestException('User creation failed.');
    }

    await this.companySettingsService.setCoreSettings(company.id);

    return user;
  }

  private async postRegistration(
    company: { id: string; name: string },
    user: { id: string },
    opts?: { emailPreVerified?: boolean },
  ) {
    // 1) send verification email — skipped when the email is already
    //    verified by an identity provider (Google signup)
    if (opts?.emailPreVerified) {
      await this.db
        .update(users)
        .set({ isVerified: true })
        .where(eq(users.id, user.id))
        .execute();
    } else {
      await this.verificationService.generateVerificationToken(
        user.id,
        company.name,
      );
    }

    // 2) seed permissions
    await this.permissionService.seedDefaultPermissionsForCompany(company.id);

    // 3) seed invoice series + order counter
    await this.invoiceService.seedDefaultInvoiceSeriesForCompany(company.id);
    await this.manualOrdersService.seedOrderCounterForCompany(company.id);

    // 4) start 14-day trial ← new
    await this.subscriptions.startTrial(company.id);

    // 5) onboarding email drip (fire-and-forget — never blocks signup)
    const [owner] = await this.db
      .select({ email: users.email, firstName: users.firstName })
      .from(users)
      .where(eq(users.id, user.id))
      .execute();
    if (owner) {
      await this.onboardingDrip
        .scheduleForNewMerchant({
          email: owner.email,
          firstName: owner.firstName ?? 'there',
        })
        .catch(() => undefined);

      // 6) let the platform team know — fire-and-forget, never blocks
      //    signup on an internal notification failing
      await this.newSignupAdmin
        .sendNewSignupAdminEmail({
          companyId: company.id,
          companyName: company.name,
          ownerName: owner.firstName ?? 'there',
          ownerEmail: owner.email,
          signedUpAt: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
  }

  // ── Registration ──────────────────────────────────────────
  async register(
    dto: CreateCompanyInput,
    opts?: { emailPreVerified?: boolean },
  ) {
    await this.checkCompanySlugAvailable(dto.slug);
    await this.checkUserNotExists(dto.email);

    const company = await this.createCompany(dto);

    const partialUser = await this.db.transaction(async (trx) => {
      return this.createUserAndBootstrapCompany(trx, company, dto);
    });

    await this.postRegistration(company, partialUser, opts);

    // Re-fetch full user so we have companyRoleId for permissions
    const [fullUser] = await this.db
      .select({
        id: users.id,
        email: users.email,
        companyId: users.companyId,
        companyRoleId: users.companyRoleId,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(users)
      .where(eq(users.id, partialUser.id))
      .limit(1)
      .execute();

    const { accessToken, refreshToken } =
      await this.tokenGenerator.generateToken(fullUser);

    await this.sessions.createSession({
      userId: fullUser.id,
      companyId: fullUser.companyId,
      refreshToken,
      ipAddress: '',
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30),
    });

    const permissions = fullUser.companyRoleId
      ? await this.permissionService.getPermissionKeysForUser(
          fullUser.companyRoleId,
        )
      : [];

    return {
      user: {
        ...fullUser,
        role: 'owner',
      },
      company,
      backendTokens: {
        accessToken,
        refreshToken,
        expiresIn: Date.now() + 1000 * 60 * 10,
      },
      permissions,
    };
  }

  // ── Get company ───────────────────────────────────────────
  async getCompanyById(companyId: string) {
    const [company] = await this.db
      .select()
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();

    if (!company) {
      throw new NotFoundException('Company not found.');
    }

    return company;
  }

  // ── Update company ────────────────────────────────────────
  async updateCompany(companyId: string, dto: UpdateCompanyInput) {
    if (dto.slug) {
      await this.checkCompanySlugAvailable(dto.slug, companyId);
    }

    await this.getCompanyById(companyId);

    const [updated] = await this.db
      .update(companies)
      .set({
        ...(dto.name && { name: dto.name }),
        ...(dto.slug && { slug: dto.slug.toLowerCase() }),
        ...(dto.legalName && { legalName: dto.legalName }),
        ...(dto.country && { country: dto.country }),
        ...(dto.vatNumber && { vatNumber: dto.vatNumber }),
        ...(dto.defaultCurrency && { defaultCurrency: dto.defaultCurrency }),
        ...(dto.timezone && { timezone: dto.timezone }),
        ...(dto.defaultLocale && { defaultLocale: dto.defaultLocale }),
        ...(dto.billingEmail && { billingEmail: dto.billingEmail }),
        ...(dto.billingCustomerId && {
          billingCustomerId: dto.billingCustomerId,
        }),
        ...(dto.billingProvider && { billingProvider: dto.billingProvider }),
        ...(dto.plan && { plan: dto.plan }),
        ...(typeof dto.isActive === 'boolean' && { isActive: dto.isActive }),
        updatedAt: new Date(),
      })
      .where(eq(companies.id, companyId))
      .returning()
      .execute();

    if (!updated) {
      throw new NotFoundException('Company not found.');
    }

    return updated;
  }
}
