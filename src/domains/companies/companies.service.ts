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
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companySubscriptions,
  users,
} from 'src/infrastructure/drizzle/schema';
import { PermissionsService } from '../iam/permissions/permissions.service';
import { CompanySettingsService } from '../company-settings/company-settings.service';
import { VerificationService, TokenGeneratorService } from '../auth/services';
import { SessionsService } from '../auth/services/sessions.service';
import { CreateCompanyInput } from './input/create-company.type';
import { UpdateCompanyInput } from './input/update-company.type';
import { currencyForCountry } from './utils/country-currency';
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
    private readonly subscriptions: CompanySubscriptionsService, // ← add
    private readonly onboardingDrip: OnboardingDripService,
    private readonly newSignupAdmin: NewSignupAdminNotificationService,
    private readonly audit: AuditLogService,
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
        useCase: dto.useCase ?? null,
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

    // 3) order/invoice/quote series are now seeded per-store, at store
    // creation time (see StoresService.createStore / SetupService), not
    // here, since a company has no stores yet.

    // 4) start 14-day trial ← new
    await this.subscriptions.startTrial(company.id);

    // 4b) Bookings entitlement, from the use case picked at signup.
    // After startTrial, which is what creates the subscription row this
    // writes to. Granted here rather than waiting for store setup so a
    // services merchant sees Bookings from their first session.
    const [{ useCase } = { useCase: null }] = await this.db
      .select({ useCase: companies.useCase })
      .from(companies)
      .where(eq(companies.id, company.id))
      .limit(1)
      .execute();

    if (useCase === 'booking') {
      await this.db
        .update(companySubscriptions)
        .set({ bookingsEnabled: true, updatedAt: new Date() })
        .where(eq(companySubscriptions.companyId, company.id))
        .execute();
    }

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
  async updateCompany(
    companyId: string,
    dto: UpdateCompanyInput,
    actor?: { id: string; ip?: string },
  ) {
    if (dto.slug) {
      await this.checkCompanySlugAvailable(dto.slug, companyId);
    }

    const before = await this.getCompanyById(companyId);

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

    // Currency, country and timezone from here decide how money is
    // formatted, taxed and settled across the whole system, so a quiet
    // change to one explains a lot of downstream confusion.
    if (actor) {
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of [
        'name',
        'slug',
        'legalName',
        'country',
        'vatNumber',
        'defaultCurrency',
        'timezone',
        'billingEmail',
        'isActive',
      ] as const) {
        if (
          (before as Record<string, unknown>)[key] !==
          (updated as Record<string, unknown>)[key]
        ) {
          changed[key] = {
            from: (before as Record<string, unknown>)[key],
            to: (updated as Record<string, unknown>)[key],
          };
        }
      }

      if (Object.keys(changed).length > 0) {
        await this.audit.logAction({
          action: 'update',
          entity: 'company',
          entityId: companyId,
          userId: actor.id,
          companyId,
          ipAddress: actor.ip,
          details: 'Updated company details',
          changes: changed,
        });
      }
    }

    return updated;
  }
}
