// src/domains/campaigns/services/campaign-unsubscribe.service.ts
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { and, eq } from 'drizzle-orm';
import { sameEmail } from '../email-match';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { customers, subscribers } from 'src/infrastructure/drizzle/schema';

type UnsubscribeTokenPayload = {
  companyId: string;
  email: string;
};

@Injectable()
export class CampaignUnsubscribeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  generateToken(companyId: string, email: string): string {
    const payload: UnsubscribeTokenPayload = {
      companyId,
      email: email.toLowerCase().trim(),
    };

    return this.jwtService.sign(payload, { expiresIn: '2y' });
  }

  buildUnsubscribeUrl(companyId: string, email: string): string {
    const apiUrl = this.configService.get<string>('API_URL');
    const token = this.generateToken(companyId, email);

    return `${apiUrl}/api/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  private verifyToken(token: string): UnsubscribeTokenPayload {
    try {
      return this.jwtService.verify<UnsubscribeTokenPayload>(token);
    } catch {
      throw new BadRequestException('Invalid or expired unsubscribe link.');
    }
  }

  async unsubscribeByToken(token: string) {
    const { companyId, email } = this.verifyToken(token);

    await this.db
      .update(subscribers)
      .set({ status: 'unsubscribed', updatedAt: new Date() })
      .where(
        and(
          eq(subscribers.companyId, companyId),
          sameEmail(subscribers.email, email),
        ),
      )
      .execute();

    await this.db
      .update(customers)
      .set({ marketingOptIn: false, updatedAt: new Date() })
      .where(
        and(
          eq(customers.companyId, companyId),
          sameEmail(customers.billingEmail, email),
        ),
      )
      .execute();

    return { email };
  }
}
