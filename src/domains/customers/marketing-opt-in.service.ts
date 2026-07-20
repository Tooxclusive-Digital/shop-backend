import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull, or, desc } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { customers, invoiceBranding } from 'src/infrastructure/drizzle/schema';
import { StoresService } from '../commerce/stores/stores.service';

type OptInTokenPayload = {
  customerId: string;
  companyId: string;
};

@Injectable()
export class MarketingOptInService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly storesService: StoresService,
  ) {}

  private get secret(): string {
    const secret = this.configService.get<string>('JWT_SECRET');
    if (!secret) throw new BadRequestException('JWT_SECRET missing');
    return secret;
  }

  generateToken(customerId: string, companyId: string): string {
    const payload: OptInTokenPayload = { customerId, companyId };
    return this.jwtService.sign(payload, {
      secret: this.secret,
      expiresIn: '30d',
    });
  }

  buildConfirmUrl(customerId: string, companyId: string): string {
    const apiUrl = this.configService.get<string>('API_URL');
    const token = this.generateToken(customerId, companyId);
    return `${apiUrl}/api/marketing-opt-in/confirm?token=${encodeURIComponent(token)}`;
  }

  private verifyToken(token: string): OptInTokenPayload {
    try {
      return this.jwtService.verify<OptInTokenPayload>(token, {
        secret: this.secret,
      });
    } catch {
      throw new BadRequestException('Invalid or expired confirmation link.');
    }
  }

  /** Company-level logo, falling back to a store-specific override if set. */
  async getBrandingLogoUrl(
    companyId: string,
    storeId?: string | null,
  ): Promise<string | null> {
    if (!storeId) {
      const [b] = await this.db
        .select({ logoUrl: invoiceBranding.logoUrl })
        .from(invoiceBranding)
        .where(
          and(
            eq(invoiceBranding.companyId, companyId),
            isNull(invoiceBranding.storeId),
          ),
        )
        .execute();
      return b?.logoUrl ?? null;
    }

    const rows = await this.db
      .select({
        logoUrl: invoiceBranding.logoUrl,
        storeId: invoiceBranding.storeId,
      })
      .from(invoiceBranding)
      .where(
        and(
          eq(invoiceBranding.companyId, companyId),
          or(
            eq(invoiceBranding.storeId, storeId),
            isNull(invoiceBranding.storeId),
          ),
        ),
      )
      .orderBy(desc(invoiceBranding.storeId))
      .execute();

    return rows[0]?.logoUrl ?? null;
  }

  /** Store-domain-aware storefront thank-you page, falling back to a plain message page if no store domain is configured. */
  private async buildThankYouRedirect(
    companyId: string,
    storeId: string | null,
  ): Promise<string | null> {
    if (!storeId) return null;
    const { url } = await this.storesService.getPrimaryStoreUrl(
      companyId,
      storeId,
    );
    return url ? `${url}/thank-you-subscribing` : null;
  }

  async confirmByToken(token: string) {
    const { customerId, companyId } = this.verifyToken(token);

    const [row] = await this.db
      .update(customers)
      .set({
        marketingOptIn: true,
        marketingOptInConfirmedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .returning({
        id: customers.id,
        displayName: customers.displayName,
        storeId: customers.storeId,
      })
      .execute();

    if (!row) {
      throw new BadRequestException('Invalid or expired confirmation link.');
    }

    const redirectUrl = await this.buildThankYouRedirect(
      companyId,
      row.storeId,
    );

    return { ...row, redirectUrl };
  }
}
