// verification.service.ts
import { randomInt } from 'crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { EmailVerificationService } from 'src/domains/notification/email/services/email-verification.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { users } from 'src/infrastructure/drizzle/schema';

@Injectable()
export class LoginVerificationService {
  constructor(
    @Inject(DRIZZLE) private db: db,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Emails a new sign-in code. The code is never returned: it reaches the
   * person only through their inbox, which is the whole point of 2FA.
   */
  async generateVerificationToken(
    userId: string,
    tempToken?: string,
  ): Promise<void> {
    if (tempToken) {
      const payload = await this.jwtService.verifyAsync(tempToken, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      userId = payload.sub;
    }

    const token = randomInt(100000, 1000000).toString();
    const expires_at = new Date(Date.now() + 1000 * 60 * 10); // valid for 10 mins

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId));

    if (!user) {
      throw new BadRequestException('User not found.');
    }

    await this.db
      .update(users)
      .set({
        verificationCode: token,
        verificationCodeExpiresAt: expires_at,
      })
      .where(eq(users.id, user.id))
      .execute();

    await this.emailVerificationService.sendVerifyLogin(user.email, token);
  }

  async regenerateVerificationToken(tempToken: string): Promise<void> {
    const payload = await this.jwtService.verifyAsync(tempToken, {
      secret: this.configService.get<string>('JWT_SECRET'),
    });

    const token = randomInt(100000, 1000000).toString();
    const expires_at = new Date(Date.now() + 1000 * 60 * 10); // valid for 10 mins

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub));

    if (!user) {
      throw new BadRequestException('User not found.');
    }

    await this.db
      .update(users)
      .set({
        verificationCode: token,
        verificationCodeExpiresAt: expires_at,
      })
      .where(eq(users.id, user.id))
      .execute();

    await this.emailVerificationService.sendVerifyLogin(user.email, token);
  }
}
