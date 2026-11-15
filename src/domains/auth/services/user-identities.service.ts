import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { userIdentities } from 'src/infrastructure/drizzle/schema';

export type IdentityProvider = 'apple' | 'google';

/** Sign-in accounts at Apple or Google linked to a user. */
@Injectable()
export class UserIdentitiesService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async find(provider: IdentityProvider, subject: string) {
    const [row] = await this.db
      .select()
      .from(userIdentities)
      .where(
        and(
          eq(userIdentities.provider, provider),
          eq(userIdentities.subject, subject),
        ),
      )
      .limit(1)
      .execute();
    return row ?? null;
  }

  /**
   * Links a provider account to a user, or refreshes the link's details
   * when it's already theirs. Refuses an account already linked to
   * someone else: one Apple ID signs in to one SalesCenta user.
   */
  async link(args: {
    userId: string;
    provider: IdentityProvider;
    subject: string;
    email?: string | null;
    isPrivateEmail?: boolean;
    refreshToken?: string | null;
  }) {
    const existing = await this.find(args.provider, args.subject);
    if (existing && existing.userId !== args.userId) {
      throw new ConflictException(
        'This account is already connected to another SalesCenta login',
      );
    }

    const now = new Date();
    if (existing) {
      await this.db
        .update(userIdentities)
        .set({
          email: args.email ?? existing.email,
          isPrivateEmail: args.isPrivateEmail ?? existing.isPrivateEmail,
          // Keep the old token when this sign-in's exchange failed.
          refreshToken: args.refreshToken ?? existing.refreshToken,
          lastUsedAt: now,
        })
        .where(eq(userIdentities.id, existing.id))
        .execute();
      return;
    }

    await this.db
      .insert(userIdentities)
      .values({
        userId: args.userId,
        provider: args.provider,
        subject: args.subject,
        email: args.email ?? null,
        isPrivateEmail: args.isPrivateEmail ?? false,
        refreshToken: args.refreshToken ?? null,
        lastUsedAt: now,
      })
      // Two sign-ins racing to link the same account: the unique index
      // keeps one, and the second is a no-op.
      .onConflictDoNothing({
        target: [userIdentities.provider, userIdentities.subject],
      })
      .execute();
  }

  /** Apple refresh tokens held for a user, for revoking on deletion. */
  async appleRefreshTokens(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ token: userIdentities.refreshToken })
      .from(userIdentities)
      .where(
        and(
          eq(userIdentities.userId, userId),
          eq(userIdentities.provider, 'apple'),
          isNotNull(userIdentities.refreshToken),
        ),
      )
      .execute();
    return rows.map((r) => r.token!).filter(Boolean);
  }
}
