// src/domains/campaigns/services/email-sender-config.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { emailSenderConfig } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { UpsertEmailSenderConfigInput } from '../inputs/email-sender.type';
import {
  emailDomain,
  PLATFORM_SENDING_DOMAIN,
  SendingDomainsService,
} from 'src/domains/notification/email/services/sending-domains.service';

@Injectable()
export class EmailSenderConfigService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly domains: SendingDomainsService,
  ) {}

  // -----------------------
  // Helpers
  // -----------------------
  private cacheKey(companyId: string, storeId: string) {
    return ['email-sender-config', companyId, storeId];
  }

  private async bumpCompany(companyId: string) {
    await this.cache.bumpCompanyVersion(companyId);
  }

  // -----------------------
  // GET config
  // -----------------------
  async getConfig(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      this.cacheKey(companyId, storeId),
      async () => {
        const [row] = await this.db
          .select()
          .from(emailSenderConfig)
          .where(
            and(
              eq(emailSenderConfig.companyId, companyId),
              eq(emailSenderConfig.storeId, storeId),
            ),
          )
          .execute();

        return row ?? null;
      },
    );
  }

  // -----------------------
  // GET config or throw
  // (used by send service — must have config before sending)
  // -----------------------
  async getConfigOrThrow(companyId: string, storeId: string) {
    const config = await this.getConfig(companyId, storeId);

    if (!config) {
      throw new NotFoundException(
        'Email sender config not found. Please configure your sender email in Settings → Email Marketing.',
      );
    }

    return config;
  }

  // -----------------------
  // UPSERT config
  // -----------------------
  async upsertConfig(
    companyId: string,
    storeId: string,
    dto: UpsertEmailSenderConfigInput,
  ) {
    // Mail can only go out from salescenta.com or a domain verified for
    // sending in our Resend account. Refuse any other here, rather than
    // let a campaign find out on the day it sends.
    if (!(await this.domains.canSendFrom(dto.fromEmail))) {
      const domain = emailDomain(dto.fromEmail) ?? 'That domain';
      throw new BadRequestException(
        `${domain} isn't set up for sending yet. Use an address on ${PLATFORM_SENDING_DOMAIN}, or ask SalesCenta to verify ${domain} for you.`,
      );
    }

    const [existing] = await this.db
      .select()
      .from(emailSenderConfig)
      .where(
        and(
          eq(emailSenderConfig.companyId, companyId),
          eq(emailSenderConfig.storeId, storeId),
        ),
      )
      .execute();

    let result;

    if (!existing) {
      const [created] = await this.db
        .insert(emailSenderConfig)
        .values({
          companyId,
          storeId,
          fromEmail: dto.fromEmail,
          fromName: dto.fromName,
          logoUrl: dto.logoUrl ?? null,
          brandColor: dto.brandColor ?? null,
          companyAddress: dto.companyAddress ?? null,
          socialLinks: dto.socialLinks ?? null,
          footerTagline: dto.footerTagline ?? null,
        })
        .returning()
        .execute();

      result = created;
    } else {
      const [updated] = await this.db
        .update(emailSenderConfig)
        .set({
          fromEmail: dto.fromEmail,
          fromName: dto.fromName,
          logoUrl: dto.logoUrl ?? null,
          brandColor: dto.brandColor ?? null,
          companyAddress: dto.companyAddress ?? null,
          socialLinks: dto.socialLinks ?? null,
          footerTagline: dto.footerTagline ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(emailSenderConfig.companyId, companyId),
            eq(emailSenderConfig.storeId, storeId),
          ),
        )
        .returning()
        .execute();

      result = updated;
    }

    await this.bumpCompany(companyId);

    return result;
  }
}
