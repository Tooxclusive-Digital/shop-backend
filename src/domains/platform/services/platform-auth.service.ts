import { Injectable } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { adminRoleEnum, adminUsers } from 'src/infrastructure/drizzle/schema';

export type VerifiedPlatformAdmin = {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
};

export type AdminRole = (typeof adminRoleEnum.enumValues)[number];

/**
 * Credential check for platform (not tenant) administrators — the people who
 * publish platform posts and send announcements.
 *
 * This used to live in landing-app's next-auth `authorize()` callback, which
 * held its own Drizzle connection. Session handling still belongs to
 * landing-app; only the credential check moved here, so `admin_users` has a
 * single reader and the password hash never leaves this service.
 */
@Injectable()
export class PlatformAuthService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * Returns the admin on success, or null on any failure. Deliberately does
   * not distinguish "no such email" from "wrong password" — the caller turns
   * either into the same generic rejection, so this can't be used to probe
   * which admin emails exist.
   */
  async verifyCredentials(
    email: string,
    password: string,
  ): Promise<VerifiedPlatformAdmin | null> {
    if (!email || !password) return null;

    const user = await this.db.query.adminUsers.findFirst({
      where: eq(adminUsers.email, email.toLowerCase()),
    });

    if (!user) return null;

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return null;

    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}
