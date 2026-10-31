import { BadRequestException, Injectable } from '@nestjs/common';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { BookingEmailVerificationNotificationService } from 'src/domains/notification/email/services/booking-email-verification.service';

const CODE_TTL_SECONDS = 10 * 60; // 10 minutes
const RESEND_COOLDOWN_SECONDS = 60; // stop a guest hammering "resend"
const MAX_ATTEMPTS = 5; // guesses per issued code, not per email overall

type StoredCode = {
  code: string;
  attempts: number;
};

function otpKey(companyId: string, storeId: string, email: string) {
  return `booking-otp:${companyId}:${storeId}:${email.trim().toLowerCase()}`;
}

function cooldownKey(companyId: string, storeId: string, email: string) {
  return `booking-otp-cooldown:${companyId}:${storeId}:${email.trim().toLowerCase()}`;
}

function verifiedKey(companyId: string, storeId: string, email: string) {
  return `booking-otp-verified:${companyId}:${storeId}:${email.trim().toLowerCase()}`;
}

// Guest bookings have no `users` row to key a verification code against
// (see auth/services/verification.service.ts and login-verification.service.ts,
// both hard-coupled to a real platform account) — this is a separate,
// deliberately lightweight Redis-only mechanism, ephemeral by design.
@Injectable()
export class BookingEmailVerificationService {
  constructor(
    private readonly cache: CacheService,
    private readonly verificationEmail: BookingEmailVerificationNotificationService,
  ) {}

  async sendCode(
    companyId: string,
    storeId: string,
    email: string,
    storeName?: string,
  ) {
    const cooldown = await this.cache.get<boolean>(
      cooldownKey(companyId, storeId, email),
    );
    if (cooldown) {
      throw new BadRequestException(
        'Please wait a moment before requesting another code',
      );
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();

    await this.cache.set<StoredCode>(
      otpKey(companyId, storeId, email),
      { code, attempts: 0 },
      { ttlSeconds: CODE_TTL_SECONDS },
    );
    await this.cache.set(cooldownKey(companyId, storeId, email), true, {
      ttlSeconds: RESEND_COOLDOWN_SECONDS,
    });
    // A guest editing their email (see the "Edit email" step) shouldn't
    // carry over a stale verified flag from a previous address.
    await this.cache.del(verifiedKey(companyId, storeId, email));

    await this.verificationEmail.sendBookingEmailVerification({
      toEmail: email,
      code,
      companyId,
      storeId,
      storeName,
    });
  }

  async verifyCode(
    companyId: string,
    storeId: string,
    email: string,
    code: string,
  ) {
    const key = otpKey(companyId, storeId, email);
    const stored = await this.cache.get<StoredCode>(key);

    if (!stored) {
      throw new BadRequestException(
        'That code has expired — request a new one',
      );
    }

    if (stored.attempts >= MAX_ATTEMPTS) {
      await this.cache.del(key);
      throw new BadRequestException(
        'Too many incorrect attempts — request a new code',
      );
    }

    if (stored.code !== code.trim()) {
      await this.cache.set<StoredCode>(
        key,
        { ...stored, attempts: stored.attempts + 1 },
        { ttlSeconds: CODE_TTL_SECONDS },
      );
      throw new BadRequestException('Incorrect code');
    }

    await this.cache.del(key);
    // Verified flag lives a little longer than the code itself — the
    // guest may spend a minute or two on the add-ons/confirm steps
    // before the actual checkout call re-checks this.
    await this.cache.set(verifiedKey(companyId, storeId, email), true, {
      ttlSeconds: 30 * 60,
    });

    return { verified: true };
  }

  async isVerified(companyId: string, storeId: string, email: string) {
    return !!(await this.cache.get<boolean>(
      verifiedKey(companyId, storeId, email),
    ));
  }
}
