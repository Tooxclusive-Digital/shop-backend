import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  customerCredentials,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CustomerAuthService } from './customer-auth.service';

type GoogleIdTokenPayload = {
  aud: string;
  email: string;
  email_verified: boolean | 'true' | 'false';
  given_name?: string;
  family_name?: string;
  name?: string;
};

/**
 * Google sign-in for storefront customers, multi-tenant safe.
 *
 * The OAuth dance happens on ONE canonical domain (the broker) because
 * Google requires pre-registered redirect URIs and merchant storefronts
 * live on arbitrary custom domains. The broker exchanges the Google code
 * here and receives a one-time redirect code; the merchant-domain
 * storefront then redeems that code for the normal customer JWT pair.
 */
@Injectable()
export class GoogleCustomerAuthService {
  private readonly logger = new Logger(GoogleCustomerAuthService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly cache: CacheService,
    private readonly customerAuth: CustomerAuthService,
  ) {}

  private codeKey(code: string) {
    return `customer-google-oauth:${code}`;
  }

  /**
   * Broker-side: exchange the Google authorization code, find-or-create
   * the customer for this store's company, and return a one-time code
   * the merchant-domain storefront can redeem.
   */
  async exchangeGoogleCode(
    companyId: string,
    input: { code: string; redirectUri: string },
  ): Promise<{ redirectCode: string }> {
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    const clientSecret = this.configService.get<string>('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new BadRequestException('Google sign-in is not configured');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: input.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: input.redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      const body = await tokenRes.text().catch(() => '');
      this.logger.warn(`Google code exchange failed: ${body.slice(0, 200)}`);
      throw new UnauthorizedException('Google sign-in failed');
    }

    const { id_token: idToken } = (await tokenRes.json()) as {
      id_token?: string;
    };
    if (!idToken) throw new UnauthorizedException('Google sign-in failed');

    // The id_token came directly from Google over TLS in exchange for our
    // client secret, so its payload is trustworthy — still validate the
    // audience and that Google verified the email.
    const payload = this.jwtService.decode<GoogleIdTokenPayload>(idToken);
    if (!payload || payload.aud !== clientId) {
      throw new UnauthorizedException('Google sign-in failed');
    }
    const emailVerified =
      payload.email_verified === true || payload.email_verified === 'true';
    if (!payload.email || !emailVerified) {
      throw new UnauthorizedException(
        'Your Google account email is not verified',
      );
    }

    const { customer, tokens } = await this.findOrCreateCustomer(companyId, {
      email: payload.email,
      firstName: payload.given_name,
      lastName: payload.family_name,
      name: payload.name,
    });

    const redirectCode = randomBytes(24).toString('base64url');
    await this.cache.set(
      this.codeKey(redirectCode),
      { customer, tokens, companyId },
      { ttlSeconds: 120 },
    );

    return { redirectCode };
  }

  /**
   * Merchant-domain side: redeem the one-time code for the customer +
   * token pair. Single use, 120s TTL, bound to the issuing company.
   */
  async redeemRedirectCode(companyId: string, code: string) {
    const key = this.codeKey(code);
    const payload = await this.cache.get<{
      customer: unknown;
      tokens: unknown;
      companyId: string;
    }>(key);

    if (!payload) {
      throw new UnauthorizedException('Sign-in link expired — please retry');
    }
    await this.cache.del(key);

    if (payload.companyId !== companyId) {
      throw new UnauthorizedException('Sign-in link expired — please retry');
    }

    return { customer: payload.customer, tokens: payload.tokens };
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private async findOrCreateCustomer(
    companyId: string,
    profile: {
      email: string;
      firstName?: string;
      lastName?: string;
      name?: string;
    },
  ) {
    const email = this.normalizeEmail(profile.email);

    // Existing account with this (Google-verified) email — link silently.
    const existing = await this.customerAuth.findCredentialsByEmail(
      companyId,
      email,
    );

    if (existing) {
      const tokens = await this.customerAuth.issueTokensFor({
        customerId: existing.customerId,
        companyId,
        email,
      });

      const [row] = await this.db
        .select({ displayName: customers.displayName })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            eq(customers.id, existing.customerId),
          ),
        )
        .execute();

      return {
        customer: {
          id: existing.customerId,
          companyId,
          email,
          name: row?.displayName ?? email,
        },
        tokens,
      };
    }

    // New customer — no password to store; credentials get an unguessable
    // random hash so password login stays possible only via reset.
    const displayName =
      profile.name ??
      `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim() ??
      email;

    const [customerRow] = await this.db
      .insert(customers)
      .values({
        companyId,
        displayName: displayName || email,
        type: 'individual',
        firstName: profile.firstName,
        lastName: profile.lastName,
        billingEmail: email,
        marketingOptIn: false,
        isActive: true,
      })
      .returning({
        id: customers.id,
        companyId: customers.companyId,
        displayName: customers.displayName,
      })
      .execute();

    const passwordHash = await bcrypt.hash(
      randomBytes(32).toString('base64url'),
      10,
    );

    await this.db
      .insert(customerCredentials)
      .values({
        companyId,
        customerId: customerRow.id,
        email,
        passwordHash,
        isVerified: true, // Google verified the email
      })
      .execute();

    const tokens = await this.customerAuth.issueTokensFor({
      customerId: customerRow.id,
      companyId,
      email,
    });

    return {
      customer: {
        id: customerRow.id,
        companyId,
        email,
        name: customerRow.displayName,
      },
      tokens,
    };
  }
}
