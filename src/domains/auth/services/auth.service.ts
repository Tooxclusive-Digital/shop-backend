// auth.service.ts
import {
  Injectable,
  Inject,
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companyRoles,
  users,
} from 'src/infrastructure/drizzle/schema';
import { count } from 'drizzle-orm';
import { UserService } from './user.service';
import { TokenGeneratorService } from './token-generator.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { LoginVerificationService } from './login-verification.service';
import { PermissionsService } from '../../iam/permissions/permissions.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { SessionsService } from './sessions.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { PaystackAutoRenewService } from 'src/domains/subscriptions/services/paystack-auto-renew.service';
import {
  walletOwedMinor,
  wipeCompany,
} from 'src/domains/companies/wipe/company-wipe';
import { JwtType, User } from 'src/domains/iam/types/user.type';
import { LoginInput } from '../inputs';
import { staffUserIdFrom } from '../strategies/staff-token';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly userService: UserService,
    private readonly tokenGeneratorService: TokenGeneratorService,
    private readonly auditService: AuditLogService,
    private readonly verifyLogin: LoginVerificationService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly companySettingsService: CompanySettingsService,
    private readonly permissionsService: PermissionsService,
    private readonly session: SessionsService,
    private readonly logger: PinoLogger,
    private readonly aws: AwsService,
    private readonly cache: CacheService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {}

  // -----------------------------
  // Core login completion
  // -----------------------------
  private async completeLogin(user: any, ip: string) {
    // Update lastLogin
    await this.db
      .update(users)
      .set({ lastLogin: new Date() })
      .where(eq(users.id, user.id))
      .execute();

    // Load full user + company + role info
    const [updatedUser] = await this.db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        role: companyRoles.name,
        companyId: users.companyId,
        avatar: users.avatar,
        roleId: users.companyRoleId,
        plan: companies.plan,
        trialEndsAt: companies.trialEndsAt,
        onboardingCompleted: users.onboardingCompleted,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .innerJoin(companies, eq(users.companyId, companies.id))
      .where(eq(users.id, user.id))
      .execute();

    // Log login event
    await this.auditService.logAction({
      action: 'Login',
      entity: 'Authentication',
      userId: user.id,
      details: 'User logged in',
      ipAddress: ip,
    });

    // Generate tokens
    const { accessToken, refreshToken } =
      await this.tokenGeneratorService.generateToken(user);

    await this.session.createSession({
      userId: user.id,
      companyId: user.companyId,
      refreshToken,
      ipAddress: ip,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30), // 30 days
    });

    // Role keys plus plan/trial tags. Shared with GET /permissions/me so
    // the list issued at login and the list the client refetches are
    // always the same.
    const permissions =
      await this.permissionsService.getEffectivePermissionsForUser({
        roleId: updatedUser.roleId,
        plan: updatedUser.plan,
        trialEndsAt: updatedUser.trialEndsAt,
      });

    const onboardingCompleted = !!user.onboardingCompleted;

    return {
      user: updatedUser,
      backendTokens: {
        accessToken,
        refreshToken,
        expiresIn: Date.now() + 1000 * 60 * 10,
      },
      permissions, // includes plan.* and trial.* tags
      onboardingCompleted,
    };
  }

  // -----------------------------
  // Login (dashboard-only, no ESS)
  // -----------------------------
  async login(dto: LoginInput, ip: string) {
    const user = await this.validateUser(dto.email, dto.password);

    const [role] = await this.db
      .select({ name: companyRoles.name, id: companyRoles.id })
      .from(companyRoles)
      .where(eq(companyRoles.id, user.companyRoleId))
      .execute();

    if (!role) {
      this.logger.warn(
        { email: dto.email, ip },
        'Login rejected: role not found',
      );
      throw new BadRequestException('Invalid credentials');
    }

    // 2FA check
    const now = new Date();
    const lastLogin = user.lastLogin ? new Date(user.lastLogin) : null;
    const hoursSinceLastLogin = lastLogin
      ? (now.getTime() - lastLogin.getTime()) / (1000 * 60 * 60)
      : Infinity;

    const companySettings =
      await this.companySettingsService.getTwoFactorAuthSetting(user.companyId);

    if (hoursSinceLastLogin > 48 && companySettings.twoFactorAuth) {
      await this.verifyLogin.generateVerificationToken(user.id);
      const tempToken =
        await this.tokenGeneratorService.generateTempToken(user);

      this.logger.info(
        { userId: user.id, email: dto.email, ip },
        '2FA required due to inactivity',
      );

      return {
        status: 'verification_required',
        requiresVerification: true,
        tempToken,
        message: 'Verification code sent',
      };
    }

    this.logger.info(
      { userId: user.id, email: dto.email, role: role.name, ip },
      'Login successful',
    );

    return this.completeLogin(user, ip);
  }

  // -----------------------------
  // 2FA verification
  // -----------------------------
  async verifyCode(tempToken: string, code: string, ip: string) {
    const payload = await this.jwtService.verifyAsync(tempToken, {
      secret: this.configService.get<string>('JWT_SECRET'),
    });
    if (payload?.purpose !== '2fa') {
      throw new UnauthorizedException('Invalid verification session');
    }

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .execute();

    if (!user || user.verificationCode !== code) {
      throw new BadRequestException('Invalid verification code');
    }

    if (
      !user.verificationCodeExpiresAt ||
      user.verificationCodeExpiresAt < new Date()
    ) {
      throw new BadRequestException('Verification code expired');
    }

    // Clear verification fields
    await this.db
      .update(users)
      .set({
        verificationCode: null,
        verificationCodeExpiresAt: null,
      })
      .where(eq(users.id, user.id))
      .execute();

    return this.completeLogin(user, ip);
  }

  // -----------------------------
  // Refresh token
  // -----------------------------
  async refreshToken(user: JwtType & { act?: string }) {
    // An impersonation token must never be exchanged for a normal one.
    // The payload below is rebuilt from sub/email alone, so refreshing
    // would drop the `act` claim and hand support a clean 4-hour token —
    // turning bounded, attributed access into unattributed access that
    // renews indefinitely. Support's client requests a fresh
    // impersonation token from the grant instead, which re-checks that
    // the grant is still live.
    if (user.act) {
      throw new UnauthorizedException(
        'Impersonation sessions cannot be refreshed.',
      );
    }

    // JWT_REFRESH_SECRET also signs storefront shoppers' refresh tokens.
    // Only a staff refresh token (sub = a user ID, no type) mints a staff
    // login, and only for a user who still exists and isn't removed.
    const userId = staffUserIdFrom(user);
    const [staff] = await this.db
      .select({ id: users.id, email: users.email, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException('Invalid token');
    }

    const payload = {
      email: staff.email,
      sub: staff.id,
    };

    const { accessToken } =
      await this.tokenGeneratorService.generateToken(payload);

    return {
      accessToken,
      expiresIn: Date.now() + 1000 * 60 * 10,
    };
  }

  // -----------------------------
  // Validate user credentials
  // -----------------------------
  private async validateUser(email: string, password: string) {
    const user = await this.userService.findUserByEmail(email.toLowerCase());

    if (!user) {
      throw new NotFoundException('Invalid email or password');
    }

    const passwordIsValid = await bcrypt.compare(password, user.password);

    if (!passwordIsValid) {
      throw new BadRequestException('Invalid credentials');
    }

    if (!user.isActive) {
      throw new BadRequestException('This account has been removed');
    }

    return user;
  }

  // -----------------------------
  // Logout
  // -----------------------------
  async logout(user: User) {
    await this.session.revokeSession(user.id);
    return { message: 'Logged out successfully' };
  }

  // -----------------------------
  // Google sign-in
  // -----------------------------

  /**
   * Verify a Google ID token server-side. The token comes from the admin
   * app's own OAuth flow, but we never trust it without checking Google.
   */
  private async verifyGoogleIdToken(idToken: string): Promise<{
    email: string;
    firstName?: string;
    lastName?: string;
  }> {
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) {
      throw new BadRequestException('Google sign-in is not configured');
    }

    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!res.ok) throw new UnauthorizedException('Google sign-in failed');

    const info = (await res.json()) as {
      aud?: string;
      email?: string;
      email_verified?: string | boolean;
      given_name?: string;
      family_name?: string;
    };

    const emailVerified =
      info.email_verified === true || info.email_verified === 'true';
    if (info.aud !== clientId || !info.email || !emailVerified) {
      throw new UnauthorizedException('Google sign-in failed');
    }

    return {
      email: info.email.trim().toLowerCase(),
      firstName: info.given_name,
      lastName: info.family_name,
    };
  }

  /**
   * Google entry point: existing users are logged in directly (email
   * ownership is proven by Google, so no password/2FA step); unknown
   * emails get a short-lived signup ticket the register form redeems.
   */
  async loginWithGoogle(idToken: string, ip: string) {
    const profile = await this.verifyGoogleIdToken(idToken);

    const user = await this.userService.findUserByEmail(profile.email);
    if (user) {
      if (!user.isActive) {
        throw new BadRequestException('This account has been removed');
      }
      return this.completeLogin(user, ip);
    }

    const jwtSecret = this.configService.get<string>('JWT_SECRET');
    const ticket = this.jwtService.sign(
      { ...profile, purpose: 'google-signup' },
      { secret: jwtSecret, expiresIn: 15 * 60 },
    );

    return {
      status: 'needs_registration' as const,
      ticket,
      profile,
    };
  }

  // -----------------------------
  // Account deletion
  // -----------------------------
  /**
   * Deletes the requesting user's own account after re-verifying their
   * password. An owner may only delete their account this way while they
   * are the sole remaining user in the company (which deletes the whole
   * company, its data and its files); otherwise they must transfer
   * ownership or remove their teammates first, since deleting the owner's
   * `users` row alone would orphan a company that other people still
   * depend on.
   */
  async deleteAccount(user: User, password: string): Promise<void> {
    const [existing] = await this.db
      .select({ id: users.id, password: users.password })
      .from(users)
      .where(eq(users.id, user.id))
      .execute();

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const passwordIsValid = await bcrypt.compare(password, existing.password);
    if (!passwordIsValid) {
      throw new BadRequestException('Incorrect password');
    }

    if (user.role === 'owner') {
      const [{ value: teammateCount }] = await this.db
        .select({ value: count() })
        .from(users)
        .where(eq(users.companyId, user.companyId))
        .execute();

      if (teammateCount > 1) {
        throw new BadRequestException(
          'Transfer ownership or remove your teammates before deleting your account, since other people still depend on this company.',
        );
      }

      // Deleting the company deletes its wallet, and with it the record of
      // what SalesCenta owes for international sales. Pay that out first.
      const owedMinor = await walletOwedMinor(this.db, user.companyId);
      if (owedMinor > 0) {
        const owed = `₦${(owedMinor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
        throw new BadRequestException(
          `SalesCenta still owes you ${owed} from international sales. You can delete your account once it has been paid out to your bank.`,
        );
      }

      // A Paystack auto-renew subscription isn't deleted with the company:
      // Paystack would keep charging the card, and the code that could stop
      // it goes with the company row. So it's stopped first, or not at all.
      const stopped = await this.autoRenew.disableForCompany(
        user.companyId,
        'account deleted',
      );
      if (!stopped) {
        throw new BadRequestException(
          "We couldn't stop your plan's automatic card payments just now. Please try again in a few minutes.",
        );
      }

      // The audit row's userId FK cascades on user deletion, so it must be
      // written before the delete, not after — otherwise deleting the
      // company (and its users) would wipe the very record we're writing,
      // or worse, insert against an already-deleted user.
      await this.auditService.logAction({
        action: 'DeleteAccount',
        entity: 'Authentication',
        userId: user.id,
        details: `Account deleted (role: ${user.role})`,
      });

      // Sole remaining user: deletes the company, this user row, sessions,
      // everything else scoped to companyId, and the uploaded files.
      await wipeCompany(
        { db: this.db, aws: this.aws, cache: this.cache, logger: this.logger },
        user.companyId,
      );
    } else {
      await this.auditService.logAction({
        action: 'DeleteAccount',
        entity: 'Authentication',
        userId: user.id,
        details: `Account deleted (role: ${user.role})`,
      });

      await this.session.revokeAllForUser(user.id);
      await this.db.delete(users).where(eq(users.id, user.id)).execute();
    }
  }

  /** Redeemed by company registration to skip the password step. */
  verifyGoogleSignupTicket(ticket: string): {
    email: string;
    firstName?: string;
    lastName?: string;
  } {
    const jwtSecret = this.configService.get<string>('JWT_SECRET');
    try {
      const payload = this.jwtService.verify(ticket, { secret: jwtSecret });
      if (payload?.purpose !== 'google-signup' || !payload?.email) {
        throw new Error('bad ticket');
      }
      return {
        email: payload.email,
        firstName: payload.firstName,
        lastName: payload.lastName,
      };
    } catch {
      throw new UnauthorizedException(
        'Google signup session expired — please try again',
      );
    }
  }
}
