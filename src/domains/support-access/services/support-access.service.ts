import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { randomBytes, createHash } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  adminUsers,
  companies,
  companyRoles,
  supportAccessGrants,
  users,
} from 'src/infrastructure/drizzle/schema';
import { SupportAccessEmailService } from 'src/domains/notification/email/services/support-access.service';
import { TokenGeneratorService } from 'src/domains/auth/services/token-generator.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';

/** A handoff code's whole life. Long enough for a redirect, short enough
 *  that a URL sitting in history or a log is worthless. */
const HANDOFF_TTL_SECONDS = 60;

const handoffKey = (code: string) => `support-access:handoff:${code}`;

/** How long the merchant has to click Approve. Long on purpose: a dead
 *  link means support has to email them all over again. */
const CONSENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** How long support can work once approved. 7 days: setting up a store
 *  takes days of work, and asking the merchant to approve again every day
 *  stalled it. The merchant can still end it at any time. */
const SESSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class SupportAccessService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly config: ConfigService,
    private readonly email: SupportAccessEmailService,
    private readonly tokens: TokenGeneratorService,
    private readonly cache: CacheService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditLogService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Support asks a merchant for access. Emails them a consent link;
   * grants nothing until they approve.
   */
  async requestAccess(params: {
    /** The specific owner support selected — not a company to guess from. */
    merchantUserId: string;
    requestedByAdminUserId: string;
    reason: string;
  }) {
    // Re-checked rather than trusted from the request: this decides who
    // receives a link that can grant access to a business, so the role
    // has to hold at send time, not just when the search ran.
    const [merchant] = await this.db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        companyId: users.companyId,
        role: companyRoles.name,
      })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(and(eq(users.id, params.merchantUserId), eq(users.isActive, true)))
      .limit(1)
      .execute();

    if (!merchant) {
      throw new NotFoundException('That merchant account no longer exists.');
    }

    if (merchant.role !== 'owner') {
      throw new ForbiddenException(
        'Support access can only be requested from a store owner.',
      );
    }

    // Raw token goes in the email and is never stored; only its hash is.
    const token = randomBytes(32).toString('hex');
    const now = new Date();

    const [grant] = await this.db
      .insert(supportAccessGrants)
      .values({
        // From the user row, so the grant can never name a company the
        // selected owner does not belong to.
        companyId: merchant.companyId,
        merchantUserId: merchant.id,
        requestedByAdminUserId: params.requestedByAdminUserId,
        reason: params.reason.trim(),
        tokenHash: this.hash(token),
        consentExpiresAt: new Date(now.getTime() + CONSENT_WINDOW_MS),
      })
      .returning()
      .execute();

    // Points at the backend, not a frontend: the consent page is served
    // here as HTML, the same way unsubscribe is. The merchant may not be
    // signed in, and requiring a frontend to be up before they can
    // *decline* access would be backwards.
    const baseUrl = this.config.get<string>('API_URL');
    // One link, no decision in it. The page shows what is being asked and
    // carries the two buttons — approving takes a deliberate click there.
    // A mail client's link preview, a security scanner or a prefetch that
    // merely fetches this URL must not be able to grant account access.
    const link = `${baseUrl}/api/support-access?token=${token}`;

    await this.email.sendConsentRequest({
      email: merchant.email,
      name: merchant.firstName || 'there',
      reason: grant.reason,
      reviewUrl: link,
    });

    // The raw token is deliberately not returned: support must not be
    // able to approve on the merchant's behalf.
    return { id: grant.id, status: 'pending' as const };
  }

  /** Look up a grant by the raw token from the consent link. */
  private async findByToken(token: string) {
    const [grant] = await this.db
      .select()
      .from(supportAccessGrants)
      .where(eq(supportAccessGrants.tokenHash, this.hash(token)))
      .limit(1)
      .execute();

    if (!grant) throw new NotFoundException('This link is not valid.');
    return grant;
  }

  /**
   * What the merchant sees before deciding — who is asking, and why.
   * Kept deliberately thin: this is reachable with only a token.
   */
  async describeForConsent(token: string) {
    const grant = await this.findByToken(token);
    return {
      reason: grant.reason,
      requestedAt: grant.createdAt,
      status: this.statusOf(grant),
    };
  }

  /**
   * Tell the operator who asked what the merchant decided. Never throws:
   * the decision is already committed, and failing the merchant's request
   * because our own notification bounced would be the wrong way round.
   */
  private async notifyRequester(
    grant: typeof supportAccessGrants.$inferSelect,
    approved: boolean,
  ) {
    try {
      const [operator] = await this.db
        .select({ email: adminUsers.email, name: adminUsers.name })
        .from(adminUsers)
        .where(eq(adminUsers.id, grant.requestedByAdminUserId))
        .limit(1)
        .execute();

      if (!operator) return;

      const [merchant] = await this.db
        .select({
          firstName: users.firstName,
          lastName: users.lastName,
          companyName: companies.name,
        })
        .from(users)
        .innerJoin(companies, eq(companies.id, users.companyId))
        .where(eq(users.id, grant.merchantUserId))
        .limit(1)
        .execute();

      await this.email.sendDecision({
        email: operator.email,
        name: operator.name,
        merchantName:
          [merchant?.firstName, merchant?.lastName].filter(Boolean).join(' ') ||
          'The merchant',
        storeName: merchant?.companyName ?? 'their store',
        reason: grant.reason,
        approved,
        expiresAt: grant.sessionExpiresAt
          ? grant.sessionExpiresAt.toLocaleString('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : undefined,
      });
    } catch (err) {
      console.error('support-access: could not notify requester', err);
    }
  }

  async approve(token: string) {
    const grant = await this.findByToken(token);
    const status = this.statusOf(grant);

    if (status !== 'pending') {
      throw new BadRequestException(
        status === 'expired'
          ? 'This request has expired. Ask support to send a new one.'
          : 'This request has already been answered.',
      );
    }

    const now = new Date();
    const [updated] = await this.db
      .update(supportAccessGrants)
      .set({
        consentedAt: now,
        sessionExpiresAt: new Date(now.getTime() + SESSION_WINDOW_MS),
        updatedAt: now,
      })
      .where(eq(supportAccessGrants.id, grant.id))
      .returning()
      .execute();

    await this.notifyRequester(updated, true);

    return { status: 'approved' as const, expiresAt: updated.sessionExpiresAt };
  }

  async deny(token: string) {
    const grant = await this.findByToken(token);

    if (this.statusOf(grant) !== 'pending') {
      throw new BadRequestException('This request has already been answered.');
    }

    await this.db
      .update(supportAccessGrants)
      .set({ deniedAt: new Date(), updatedAt: new Date() })
      .where(eq(supportAccessGrants.id, grant.id))
      .execute();

    // Also notified on a decline: support needs to know not to wait, and
    // that asking again without talking to the merchant first would be
    // pestering them.
    await this.notifyRequester(grant, false);

    return { status: 'denied' as const };
  }

  /**
   * Revoke an already-approved grant. Separate from deny so the merchant
   * can end a session they consented to — the control that makes
   * "someone else is in my account" tolerable.
   */
  async revoke(
    grantId: string,
    companyId: string,
    actor?: { id: string; ip?: string },
  ) {
    const [grant] = await this.db
      .select()
      .from(supportAccessGrants)
      .where(
        and(
          eq(supportAccessGrants.id, grantId),
          eq(supportAccessGrants.companyId, companyId),
        ),
      )
      .limit(1)
      .execute();

    if (!grant) throw new NotFoundException('Grant not found');

    await this.db
      .update(supportAccessGrants)
      .set({ revokedAt: new Date(), updatedAt: new Date() })
      .where(eq(supportAccessGrants.id, grant.id))
      .execute();

    // The grant row records when access ended, not who ended it — and
    // cutting off a support operator mid-session is exactly the decision
    // someone asks about afterwards.
    if (actor) {
      await this.audit.logAction({
        action: 'update',
        entity: 'support_access',
        entityId: grant.id,
        userId: actor.id,
        companyId,
        ipAddress: actor.ip,
        details: 'Revoked support access',
      });
    }

    return { status: 'revoked' as const };
  }

  /**
   * The live grant for a company, if any. Step 3's token endpoint calls
   * this: no active grant, no impersonation token.
   */
  async findActiveGrant(companyId: string) {
    const [grant] = await this.db
      .select()
      .from(supportAccessGrants)
      .where(
        and(
          eq(supportAccessGrants.companyId, companyId),
          isNull(supportAccessGrants.revokedAt),
          isNull(supportAccessGrants.deniedAt),
          sql`${supportAccessGrants.consentedAt} IS NOT NULL`,
          gt(supportAccessGrants.sessionExpiresAt, new Date()),
        ),
      )
      .orderBy(desc(supportAccessGrants.consentedAt))
      .limit(1)
      .execute();

    return grant ?? null;
  }

  /**
   * Start a session and hand back a short code, not the token itself.
   *
   * The token is a live credential for someone's business. Passing it
   * through a redirect would leave it in browser history, the support
   * app's server logs and any screen recording — for its full 30-minute
   * life. This code is single-use and dies in 60 seconds, so a leaked URL
   * is worth nothing by the time anyone reads it.
   */
  async createHandoffCode(params: {
    grantId: string;
    actingAdminUserId: string;
  }) {
    // Issued first: if the grant is not usable this throws before any
    // code exists.
    const session = await this.issueImpersonationToken(params);

    const code = randomBytes(24).toString('base64url');
    await this.cache.set(
      handoffKey(code),
      {
        accessToken: session.accessToken,
        companyId: session.companyId,
        grantId: params.grantId,
      },
      { ttlSeconds: HANDOFF_TTL_SECONDS },
    );

    return { code, expiresInSeconds: HANDOFF_TTL_SECONDS };
  }

  /**
   * Redeem a handoff code, once.
   *
   * Deleted before the token is returned rather than after: a code that
   * two requests race on must succeed for at most one of them, and
   * deleting last would let both through.
   */
  async redeemHandoffCode(code: string) {
    const key = handoffKey(code);
    const payload = await this.cache.get<{
      accessToken: string;
      companyId: string;
      grantId: string;
    }>(key);

    if (!payload) {
      throw new ForbiddenException(
        'This link has already been used or has expired.',
      );
    }

    await this.cache.del(key);

    // Re-checked at redemption, not just at issue: a merchant who revoked
    // in the seconds between the two must not get a session anyway.
    const [grant] = await this.db
      .select()
      .from(supportAccessGrants)
      .where(eq(supportAccessGrants.id, payload.grantId))
      .limit(1)
      .execute();

    if (!grant || this.statusOf(grant) !== 'active') {
      throw new ForbiddenException('This support session is no longer active.');
    }

    const [merchant] = await this.db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        companyId: users.companyId,
        role: companyRoles.name,
        // Read by admin's jwt callback — omitted, the session carries
        // undefined and the app treats the merchant as not onboarded.
        onboardingCompleted: users.onboardingCompleted,
        avatar: users.avatar,
      })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(eq(users.id, grant.merchantUserId))
      .limit(1)
      .execute();

    if (!merchant) throw new NotFoundException('Merchant user not found');

    // The merchant's own permissions, not an empty list. Admin hides
    // navigation and actions the current user lacks, so without these an
    // impersonated session can authenticate and still show almost nothing
    // — which looks like a broken session rather than a working one.
    //
    // Derived here from the merchant's role and plan exactly as a normal
    // login does, so support sees precisely what the merchant sees.
    const permissions =
      await this.permissions.getEffectivePermissionsForCurrentUser(merchant.id);

    return {
      accessToken: payload.accessToken,
      user: {
        id: merchant.id,
        email: merchant.email,
        firstName: merchant.firstName,
        lastName: merchant.lastName,
        companyId: merchant.companyId,
        role: merchant.role,
        onboardingCompleted: merchant.onboardingCompleted,
        avatar: merchant.avatar,
      },
      permissions,
      sessionExpiresAt: grant.sessionExpiresAt,
    };
  }

  /**
   * Exchange a live grant for an impersonation token.
   *
   * The grant is re-checked on every call, not just the first: a merchant
   * who revokes mid-session must lose support immediately, and a token
   * that outlived its grant must not be renewable.
   */
  async issueImpersonationToken(params: {
    grantId: string;
    actingAdminUserId: string;
  }) {
    const [grant] = await this.db
      .select()
      .from(supportAccessGrants)
      .where(eq(supportAccessGrants.id, params.grantId))
      .limit(1)
      .execute();

    if (!grant) throw new NotFoundException('Grant not found');

    const status = this.statusOf(grant);
    if (status !== 'active') {
      // Deliberately specific: support needs to know whether to wait, ask
      // again, or stop. None of it is sensitive — they already know a
      // request exists, having made it.
      throw new ForbiddenException(
        status === 'pending'
          ? 'The merchant has not approved this request yet.'
          : status === 'revoked'
            ? 'The merchant revoked this access.'
            : status === 'denied'
              ? 'The merchant denied this request.'
              : 'This access has ended. Request it again.',
      );
    }

    // Whoever asked is the only one who may act on it. Without this, any
    // support operator could ride a colleague's approved grant, and the
    // audit trail would name the wrong person.
    if (grant.requestedByAdminUserId !== params.actingAdminUserId) {
      throw new ForbiddenException(
        'This access was granted to a different team member.',
      );
    }

    const [merchant] = await this.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, grant.merchantUserId))
      .limit(1)
      .execute();

    if (!merchant) throw new NotFoundException('Merchant user not found');

    const accessToken = await this.tokens.generateImpersonationToken({
      merchant,
      actingAdminUserId: params.actingAdminUserId,
      grantId: grant.id,
    });

    await this.db
      .update(supportAccessGrants)
      .set({ lastResumedAt: new Date(), updatedAt: new Date() })
      .where(eq(supportAccessGrants.id, grant.id))
      .execute();

    return {
      accessToken,
      companyId: grant.companyId,
      sessionExpiresAt: grant.sessionExpiresAt,
    };
  }

  /**
   * Find a merchant to request access for.
   *
   * Support has no other way to get a companyId — there is no company
   * browser in this tool, and asking them to paste a UUID from a database
   * is how the wrong merchant gets emailed.
   *
   * Returns the account-holder's email so support can confirm they are
   * about to email the right person before sending.
   */
  async searchOwners(query: string) {
    const q = query.trim();
    if (q.length < 2) return [];

    // One row per OWNER, not per company. Support is choosing a person to
    // email, not a business — a company can have several owners (one here
    // has three), and picking for them means the request goes to whoever
    // a heuristic lands on rather than whoever support meant.
    //
    // Owners only: consenting to let an outsider into the business is not
    // something a sales or warehouse_staff account should be able to do
    // on the owner's behalf. That is a question of authority, not
    // convenience.
    return this.db
      .select({
        merchantUserId: users.id,
        companyId: companies.id,
        companyName: companies.name,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(users)
      .innerJoin(companies, eq(companies.id, users.companyId))
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(
        and(
          eq(users.isActive, true),
          eq(companyRoles.name, 'owner'),
          sql`(${companies.name} ILIKE ${'%' + q + '%'} OR ${users.email} ILIKE ${'%' + q + '%'})`,
        ),
      )
      .orderBy(companies.name, users.email)
      .limit(25)
      .execute();
  }

  /**
   * Every request this operator has made, newest first.
   *
   * The support UI's main view: without it a merchant's approval lands
   * silently and there is nowhere to see that it happened, let alone act
   * on it.
   */
  async listForOperator(adminUserId: string) {
    const rows = await this.db
      .select({
        id: supportAccessGrants.id,
        reason: supportAccessGrants.reason,
        createdAt: supportAccessGrants.createdAt,
        consentedAt: supportAccessGrants.consentedAt,
        sessionExpiresAt: supportAccessGrants.sessionExpiresAt,
        deniedAt: supportAccessGrants.deniedAt,
        revokedAt: supportAccessGrants.revokedAt,
        consentExpiresAt: supportAccessGrants.consentExpiresAt,
        companyName: companies.name,
        merchantEmail: users.email,
      })
      .from(supportAccessGrants)
      .innerJoin(companies, eq(companies.id, supportAccessGrants.companyId))
      .innerJoin(users, eq(users.id, supportAccessGrants.merchantUserId))
      .where(eq(supportAccessGrants.requestedByAdminUserId, adminUserId))
      .orderBy(desc(supportAccessGrants.createdAt))
      .limit(50)
      .execute();

    return rows.map((r) => ({
      id: r.id,
      reason: r.reason,
      companyName: r.companyName,
      merchantEmail: r.merchantEmail,
      requestedAt: r.createdAt,
      sessionExpiresAt: r.sessionExpiresAt,
      status: this.statusOf(r),
    }));
  }

  /** History for a company — what support has asked for and when. */
  async listForCompany(companyId: string) {
    const grants = await this.db
      .select()
      .from(supportAccessGrants)
      .where(eq(supportAccessGrants.companyId, companyId))
      .orderBy(desc(supportAccessGrants.createdAt))
      .execute();

    return grants.map((g) => ({
      id: g.id,
      reason: g.reason,
      status: this.statusOf(g),
      requestedAt: g.createdAt,
      consentedAt: g.consentedAt,
      sessionExpiresAt: g.sessionExpiresAt,
    }));
  }

  /**
   * Takes only the five fields it reads, not a whole row: callers that
   * select a subset (the operator's list joins in company and merchant
   * columns) can then share this rather than casting a partial row to a
   * full one, which TypeScript rightly refuses.
   */
  private statusOf(grant: {
    revokedAt: Date | null;
    deniedAt: Date | null;
    consentedAt: Date | null;
    sessionExpiresAt: Date | null;
    consentExpiresAt: Date;
  }) {
    if (grant.revokedAt) return 'revoked' as const;
    if (grant.deniedAt) return 'denied' as const;

    if (grant.consentedAt) {
      const live =
        grant.sessionExpiresAt && grant.sessionExpiresAt > new Date();
      return live ? ('active' as const) : ('ended' as const);
    }

    return grant.consentExpiresAt < new Date()
      ? ('expired' as const)
      : ('pending' as const);
  }
}
