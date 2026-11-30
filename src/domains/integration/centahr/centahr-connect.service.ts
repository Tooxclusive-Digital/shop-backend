import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  integrationAuthCodes,
  integrationConnections,
  users,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import type { User } from 'src/domains/iam/types/user.type';
import { CentahrClient, centahrClient } from './centahr.config';
import { CentahrError } from './centahr.errors';

/** What a call made with a connection key acts as. */
export type CentahrConnection = {
  connectionId: string;
  companyId: string;
  clientId: string;
  /** The owner who chose Allow, for the audit trail; null if they've gone. */
  approvedByUserId: string | null;
};

const CODE_TTL_MS = 10 * 60 * 1000;
/** Last-used is written at most this often, not on every call. */
const TOUCH_EVERY_MS = 5 * 60 * 1000;

export const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function sameSecret(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Connecting CentaHR to a company, "Sign in with…" style
 * (workspace/docs/unification/phase-2-api.md): the owner approves on
 * SalesCenta's /connect/centahr page, the browser goes back to CentaHR
 * with a one-time code, and CentaHR's server trades it for a connection
 * key. The key acts for that company until either side revokes it.
 * Only hashes of codes and keys are stored.
 */
@Injectable()
export class CentahrConnectService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly audit: AuditLogService,
  ) {}

  /** Read per call, so a changed env var needs no code change. */
  client(): CentahrClient {
    return centahrClient();
  }

  /**
   * The client and the address to send them back to, checked before the
   * page shows anything. A wrong one gets an error and no redirect, so
   * the page can never be used to send someone elsewhere.
   */
  checkRequest(clientId: string, redirectUri: string) {
    const client = this.client();
    if (!clientId || clientId !== client.clientId || !client.clientSecret) {
      throw new BadRequestException(
        "This link isn't from an app SalesCenta knows. Start again from CentaHR.",
      );
    }
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      throw new BadRequestException(
        "This link's return address isn't one SalesCenta allows. Start again from CentaHR.",
      );
    }
    return client;
  }

  /** What the approval page shows. */
  async consentInfo(user: User, clientId: string, redirectUri: string) {
    const client = this.checkRequest(clientId, redirectUri);
    const [company] = await this.db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(eq(companies.id, user.companyId))
      .limit(1)
      .execute();
    return {
      client: { id: client.clientId, name: client.name },
      company: { id: user.companyId, name: company?.name ?? 'Your company' },
      canApprove: this.canApprove(user),
      connection: await this.status(user.companyId),
    };
  }

  /**
   * Only an owner, signed in as themselves, approves: the connection can
   * invite people, change their roles and switch them off, which in
   * SalesCenta's own screens only an owner can do. A support operator
   * inside the account can't approve for them.
   */
  private canApprove(user: User) {
    return user.role === 'owner' && !user.impersonatedBy;
  }

  /**
   * Allow or Deny, answered with where to send the browser: back to
   * CentaHR with a one-time code, or with access_denied. `state` goes back
   * exactly as it came.
   */
  async decide(
    user: User,
    input: {
      clientId: string;
      redirectUri: string;
      state: string;
      allow: boolean;
    },
  ) {
    const client = this.checkRequest(input.clientId, input.redirectUri);
    if (!this.canApprove(user)) {
      throw new ForbiddenException(
        'Only the account owner can connect CentaHR. Ask them to do it.',
      );
    }
    const back = new URL(input.redirectUri);
    if (!input.allow) {
      back.searchParams.set('error', 'access_denied');
      back.searchParams.set('state', input.state);
      return { redirectTo: back.toString() };
    }

    const code = randomBytes(32).toString('base64url');
    await this.db
      .insert(integrationAuthCodes)
      .values({
        codeHash: sha256(code),
        companyId: user.companyId,
        clientId: client.clientId,
        redirectUri: input.redirectUri,
        userId: user.id,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      })
      .execute();
    // Old codes are no use to anyone.
    await this.db
      .delete(integrationAuthCodes)
      .where(
        lt(
          integrationAuthCodes.expiresAt,
          new Date(Date.now() - 24 * 60 * 60 * 1000),
        ),
      )
      .execute();

    back.searchParams.set('code', code);
    back.searchParams.set('state', input.state);
    return { redirectTo: back.toString() };
  }

  /**
   * CentaHR's server trading the code for the company's connection key.
   * The code works once, for 10 minutes, for the client and address it was
   * issued to. Connecting again revokes the company's old key.
   */
  async exchange(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  }) {
    const client = this.client();
    if (
      !client.clientSecret ||
      input.clientId !== client.clientId ||
      !sameSecret(input.clientSecret ?? '', client.clientSecret)
    ) {
      throw new CentahrError(
        401,
        'invalid_client',
        "SalesCenta doesn't recognise this app.",
      );
    }

    const result = await this.db.transaction(async (tx) => {
      const now = new Date();
      // Claimed and used up in one step, so two trades can't both win.
      const [claimed] = await tx
        .update(integrationAuthCodes)
        .set({ usedAt: now })
        .where(
          and(
            eq(integrationAuthCodes.codeHash, sha256(input.code ?? '')),
            eq(integrationAuthCodes.clientId, client.clientId),
            eq(integrationAuthCodes.redirectUri, input.redirectUri ?? ''),
            isNull(integrationAuthCodes.usedAt),
            gt(integrationAuthCodes.expiresAt, now),
          ),
        )
        .returning({
          companyId: integrationAuthCodes.companyId,
          userId: integrationAuthCodes.userId,
        })
        .execute();
      if (!claimed) return null;

      await tx
        .update(integrationConnections)
        .set({ revokedAt: now, revokedByUserId: claimed.userId })
        .where(
          and(
            eq(integrationConnections.companyId, claimed.companyId),
            eq(integrationConnections.clientId, client.clientId),
            isNull(integrationConnections.revokedAt),
          ),
        )
        .execute();

      const key = `sck_${randomBytes(32).toString('base64url')}`;
      await tx
        .insert(integrationConnections)
        .values({
          companyId: claimed.companyId,
          clientId: client.clientId,
          keyHash: sha256(key),
          keyPrefix: key.slice(0, 10),
          createdByUserId: claimed.userId,
        })
        .execute();

      const [company] = await tx
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .where(eq(companies.id, claimed.companyId))
        .limit(1)
        .execute();
      return { key, company, userId: claimed.userId };
    });

    if (!result?.company) {
      throw new CentahrError(
        400,
        'invalid_grant',
        'That approval has expired or was already used. Connect again from CentaHR.',
      );
    }

    await this.audit.logAction({
      action: 'create',
      entity: 'integration_connection',
      userId: result.userId,
      companyId: result.company.id,
      details: `Connected ${client.name}`,
      changes: { clientId: client.clientId },
    });

    return {
      connection_key: result.key,
      company: { id: result.company.id, name: result.company.name },
    };
  }

  /** The company the key acts for, or null for a missing or revoked key. */
  async authenticate(key: string | null): Promise<CentahrConnection | null> {
    if (!key) return null;
    const client = this.client();
    const [row] = await this.db
      .select({
        id: integrationConnections.id,
        companyId: integrationConnections.companyId,
        clientId: integrationConnections.clientId,
        createdByUserId: integrationConnections.createdByUserId,
        lastUsedAt: integrationConnections.lastUsedAt,
      })
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.keyHash, sha256(key)),
          eq(integrationConnections.clientId, client.clientId),
          isNull(integrationConnections.revokedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!row) return null;

    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await this.db
        .update(integrationConnections)
        .set({ lastUsedAt: new Date(now) })
        .where(eq(integrationConnections.id, row.id))
        .execute();
    }
    return {
      connectionId: row.id,
      companyId: row.companyId,
      clientId: row.clientId,
      approvedByUserId: row.createdByUserId,
    };
  }

  /** The company's live connection, for the settings card. */
  async status(companyId: string) {
    const client = this.client();
    const [row] = await this.db
      .select({
        connectedAt: integrationConnections.createdAt,
        lastUsedAt: integrationConnections.lastUsedAt,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(integrationConnections)
      .leftJoin(users, eq(users.id, integrationConnections.createdByUserId))
      .where(
        and(
          eq(integrationConnections.companyId, companyId),
          eq(integrationConnections.clientId, client.clientId),
          isNull(integrationConnections.revokedAt),
        ),
      )
      .orderBy(desc(integrationConnections.createdAt))
      .limit(1)
      .execute();
    if (!row) return null;
    const name =
      [row.firstName, row.lastName].filter(Boolean).join(' ').trim() ||
      row.email ||
      null;
    return {
      connectedAt: row.connectedAt,
      lastUsedAt: row.lastUsedAt,
      connectedBy: name,
    };
  }

  /** Disconnecting from SalesCenta's settings. */
  async revokeForCompany(user: User) {
    if (!this.canApprove(user)) {
      throw new ForbiddenException(
        'Only the account owner can disconnect CentaHR.',
      );
    }
    const client = this.client();
    const revoked = await this.db
      .update(integrationConnections)
      .set({ revokedAt: new Date(), revokedByUserId: user.id })
      .where(
        and(
          eq(integrationConnections.companyId, user.companyId),
          eq(integrationConnections.clientId, client.clientId),
          isNull(integrationConnections.revokedAt),
        ),
      )
      .returning({ id: integrationConnections.id })
      .execute();
    if (revoked.length) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'integration_connection',
        userId: user.id,
        companyId: user.companyId,
        details: `Disconnected ${client.name}`,
        changes: { clientId: client.clientId },
      });
    }
    return { disconnected: revoked.length > 0 };
  }

  /** Disconnecting from CentaHR's side: DELETE /connection. */
  async revokeConnection(conn: CentahrConnection) {
    await this.db
      .update(integrationConnections)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(integrationConnections.id, conn.connectionId),
          isNull(integrationConnections.revokedAt),
        ),
      )
      .execute();
    if (conn.approvedByUserId) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'integration_connection',
        userId: conn.approvedByUserId,
        companyId: conn.companyId,
        details: `${this.client().name} disconnected itself`,
        changes: { clientId: conn.clientId },
      });
    }
    return { disconnected: true };
  }
}
