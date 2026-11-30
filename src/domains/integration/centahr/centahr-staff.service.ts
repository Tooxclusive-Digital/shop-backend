import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companyRoles,
  dealActivities,
  deals,
  deviceTokens,
  pipelineStages,
  sessions,
  stores,
  userStoreAccess,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { InvitationsService } from 'src/domains/auth/services/invitations.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { assertWithinQuota } from 'src/domains/subscriptions/quota-limit';
import { isDemoCompany } from 'src/domains/companies/utils/demo-company';
import { DealNotifier } from 'src/domains/pipeline/deal-notifier.service';
import {
  personNames,
  removeCollaborator,
} from 'src/domains/pipeline/deal-collaborators';
import type { CentahrConnection } from './centahr-connect.service';
import {
  alreadyElsewhere,
  invalidValue,
  ownerProtected,
  personNotFound,
} from './centahr.errors';

const OWNER = 'owner';
const LIVE_STAGES = ['open', 'on_hold'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type StaffInput = {
  externalId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  storeIds: string[];
};

export type StaffChange = Partial<{
  role: string;
  storeIds: string[];
  firstName: string;
  lastName: string;
  email: string;
}>;

type TxOrDb = db | any;

/**
 * What CentaHR reads and changes about a company's staff once connected
 * (workspace/docs/unification/phase-2-api.md). Every call is scoped to
 * the company the connection key belongs to. CentaHR owns the person,
 * SalesCenta their access: CentaHR's changes never stamp
 * role_set_by_hand_at, and the account owner is never touched.
 */
@Injectable()
export class CentahrStaffService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly invitations: InvitationsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly notifier: DealNotifier,
  ) {}

  // ------------------------------------------------------------- reading

  /**
   * Everyone in the company, the owner and switched-off people included,
   * in one list. CentaHR unlinks anyone it has linked who isn't in it.
   */
  async staff(companyId: string) {
    const people = await this.db
      .select({
        userId: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        isActive: users.isActive,
        roleName: companyRoles.name,
        roleDisplayName: companyRoles.displayName,
        roleSetByHandAt: users.roleSetByHandAt,
        externalId: users.externalId,
      })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(eq(users.companyId, companyId))
      .orderBy(asc(users.createdAt))
      .execute();
    const access = await this.storeAccessOf(
      this.db,
      people.map((p) => p.userId),
    );
    return people.map((p) => ({
      userId: p.userId,
      email: p.email.trim().toLowerCase(),
      firstName: p.firstName ?? null,
      lastName: p.lastName ?? null,
      isActive: p.isActive,
      isOwner: p.roleName === OWNER,
      role: { name: p.roleName, displayName: p.roleDisplayName ?? null },
      storeIds: access.get(p.userId) ?? [],
      roleSetByHandAt: p.roleSetByHandAt ?? null,
      externalId: p.externalId ?? null,
    }));
  }

  /** The company's stores. The first one made counts as the default. */
  async stores(companyId: string) {
    const rows = await this.liveStores(this.db, companyId);
    return rows.map((s, i) => ({ id: s.id, name: s.name, isDefault: i === 0 }));
  }

  /** The roles that can be given, custom ones included; never owner. */
  async roles(companyId: string) {
    const rows = await this.db
      .select({
        name: companyRoles.name,
        displayName: companyRoles.displayName,
        isSystem: companyRoles.isSystem,
      })
      .from(companyRoles)
      .where(
        and(
          eq(companyRoles.companyId, companyId),
          ne(companyRoles.name, OWNER),
        ),
      )
      .orderBy(asc(companyRoles.createdAt))
      .execute();
    return rows.map((r) => ({
      name: r.name,
      displayName: r.displayName ?? null,
      isSystem: r.isSystem,
    }));
  }

  /** Open deals they own and open follow-ups on them, before they leave. */
  async openWork(companyId: string, userId: string) {
    await this.member(this.db, companyId, userId);
    return this.countOpenWork(this.db, companyId, userId);
  }

  /**
   * Per person for a period, in Lagos days, both ends included: deals won
   * and their value, follow-ups done and how many on or before their day.
   * Bookings and sales come later; sales stay null until orders record
   * who made the sale.
   */
  async figures(companyId: string, from: string, to: string) {
    if (!DAY.test(from ?? '') || !DAY.test(to ?? '') || from > to) {
      throw invalidValue('Give from and to as dates, from first (YYYY-MM-DD).');
    }
    const start = sql`(${from}::date)::timestamp AT TIME ZONE 'Africa/Lagos'`;
    const end = sql`((${to}::date + 1)::timestamp) AT TIME ZONE 'Africa/Lagos'`;

    const people = await this.db
      .select({ userId: users.id })
      .from(users)
      .where(eq(users.companyId, companyId))
      .execute();

    const won = (await this.db.execute(sql`
      SELECT owner_user_id AS "userId", currency, count(*)::int AS n,
             coalesce(sum(value_minor), 0)::bigint AS total
        FROM ${deals}
       WHERE company_id = ${companyId}
         AND owner_user_id IS NOT NULL
         AND won_at >= ${start} AND won_at < ${end}
       GROUP BY owner_user_id, currency
    `)) as any;
    const done = (await this.db.execute(sql`
      SELECT assigned_to_user_id AS "userId", count(*)::int AS n,
             count(*) FILTER (
               WHERE due_at IS NULL
                  OR (done_at AT TIME ZONE 'Africa/Lagos')::date
                     <= (due_at AT TIME ZONE 'Africa/Lagos')::date
             )::int AS "onTime"
        FROM ${dealActivities}
       WHERE company_id = ${companyId}
         AND type = 'follow_up'
         AND assigned_to_user_id IS NOT NULL
         AND done_at >= ${start} AND done_at < ${end}
       GROUP BY assigned_to_user_id
    `)) as any;

    const rowsOf = <T>(res: any): T[] =>
      (Array.isArray(res) ? res : (res?.rows ?? [])) as T[];
    const wonRows = rowsOf<{
      userId: string;
      currency: string;
      n: number;
      total: string;
    }>(won);
    const doneRows = rowsOf<{ userId: string; n: number; onTime: number }>(
      done,
    );

    // A person's wins counted in every currency, valued in their main
    // one (the currency most of their wins were in).
    type Win = {
      count: number;
      mainCount: number;
      value: { amountMinor: number; currency: string };
    };
    const wins = new Map<string, Win>();
    for (const r of wonRows) {
      const n = Number(r.n);
      const value = { amountMinor: Number(r.total), currency: r.currency };
      const had = wins.get(r.userId);
      if (!had) {
        wins.set(r.userId, { count: n, mainCount: n, value });
        continue;
      }
      had.count += n;
      if (n > had.mainCount) {
        had.mainCount = n;
        had.value = value;
      }
    }
    const followUps = new Map(doneRows.map((r) => [r.userId, r]));

    return people.map((p) => {
      const w = wins.get(p.userId);
      const f = followUps.get(p.userId);
      return {
        userId: p.userId,
        dealsWon: w?.count ?? 0,
        valueWon: w ? w.value : null,
        followUpsDone: Number(f?.n ?? 0),
        followUpsDoneOnTime: Number(f?.onTime ?? 0),
        bookingsCompleted: 0,
        salesMade: null,
      };
    });
  }

  // ------------------------------------------------------------- writing

  /**
   * Gives someone access, looked up by email (case ignored):
   * - nobody: an account is made, with SalesCenta's invitation email;
   * - someone active here: linked, their access left as it is;
   * - someone switched off here: back on with the role and stores sent,
   *   and the invitation email again so they can sign in;
   * - the owner: refused; someone at another company: refused.
   */
  async addStaff(conn: CentahrConnection, input: StaffInput) {
    const email = input.email.trim().toLowerCase();
    const [found] = await this.db
      .select({
        id: users.id,
        companyId: users.companyId,
        isActive: users.isActive,
        roleName: companyRoles.name,
      })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1)
      .execute();

    if (found && found.companyId !== conn.companyId) {
      throw alreadyElsewhere(email);
    }
    if (found?.roleName === OWNER) throw ownerProtected();

    if (found?.isActive) {
      await this.db
        .update(users)
        .set({ externalId: input.externalId, updatedAt: new Date() })
        .where(eq(users.id, found.id))
        .execute();
      await this.log(conn, 'update', found.id, `Linked ${email} to CentaHR`);
      return { userId: found.id, status: 'linked_existing' as const };
    }

    const roleId = await this.roleId(this.db, conn.companyId, input.role);
    const storeIds = await this.checkStores(
      this.db,
      conn.companyId,
      input.storeIds,
    );
    await this.checkSeat(conn.companyId);
    const firstName = input.firstName?.trim() || null;
    const lastName = input.lastName?.trim() || null;

    const userId = await this.db.transaction(async (tx) => {
      let id: string;
      if (found) {
        await tx
          .update(users)
          .set({
            isActive: true,
            companyRoleId: roleId,
            externalId: input.externalId,
            updatedAt: new Date(),
          })
          .where(eq(users.id, found.id))
          .execute();
        id = found.id;
      } else {
        // Nobody knows this password: they choose theirs when they accept
        // the invitation, as anyone invited does.
        const password = await bcrypt.hash(
          randomBytes(32).toString('base64url'),
          10,
        );
        const [made] = await tx
          .insert(users)
          .values({
            email,
            password,
            companyId: conn.companyId,
            companyRoleId: roleId,
            firstName,
            lastName,
            externalId: input.externalId,
          })
          .returning({ id: users.id })
          .execute();
        id = made.id;
      }
      await this.setStores(tx, id, storeIds, conn.approvedByUserId);
      return id;
    });

    await this.forgetPermissions(conn.companyId, userId);
    await this.invite(conn, {
      email,
      name: [firstName, lastName].filter(Boolean).join(' ') || email,
      companyRoleId: roleId,
      storeIds,
    });
    const status = found ? ('reactivated' as const) : ('invited' as const);
    await this.log(
      conn,
      found ? 'update' : 'create',
      userId,
      `${found ? 'Switched back on' : 'Invited'} ${email} as ${input.role}, from CentaHR`,
    );
    return { userId, status };
  }

  /** A change the owner confirmed in CentaHR. Never stamps "set by hand". */
  async changeStaff(
    conn: CentahrConnection,
    userId: string,
    change: StaffChange,
  ) {
    const person = await this.member(this.db, conn.companyId, userId);
    if (person.roleName === OWNER) throw ownerProtected();

    const next: Partial<typeof users.$inferInsert> = {};
    if (change.role !== undefined) {
      next.companyRoleId = await this.roleId(
        this.db,
        conn.companyId,
        change.role,
      );
    }
    if (change.firstName !== undefined) {
      next.firstName = change.firstName.trim() || null;
    }
    if (change.lastName !== undefined) {
      next.lastName = change.lastName.trim() || null;
    }
    if (change.email !== undefined) {
      const email = change.email.trim().toLowerCase();
      const [other] = await this.db
        .select({ id: users.id, companyId: users.companyId })
        .from(users)
        .where(and(sql`lower(${users.email}) = ${email}`, ne(users.id, userId)))
        .limit(1)
        .execute();
      if (other && other.companyId !== conn.companyId) {
        throw alreadyElsewhere(email);
      }
      if (other) {
        throw invalidValue(
          `Someone else in this company already signs in with ${email}.`,
        );
      }
      next.email = email;
    }
    const storeIds =
      change.storeIds !== undefined
        ? await this.checkStores(this.db, conn.companyId, change.storeIds)
        : null;

    await this.db.transaction(async (tx) => {
      if (Object.keys(next).length) {
        await tx
          .update(users)
          .set({ ...next, updatedAt: new Date() })
          .where(eq(users.id, userId))
          .execute();
      }
      if (storeIds) {
        await this.setStores(tx, userId, storeIds, conn.approvedByUserId);
      }
    });

    await this.forgetPermissions(conn.companyId, userId);
    const what = Object.keys(change).join(', ');
    await this.log(conn, 'update', userId, `Changed ${what}, from CentaHR`);
    return (await this.staff(conn.companyId)).find((p) => p.userId === userId);
  }

  /**
   * Which CentaHR employee each person is, or none. Anyone not in this
   * company, and the owner, are skipped rather than failing the lot.
   */
  async link(
    conn: CentahrConnection,
    links: { userId: string; externalId: string | null }[],
  ) {
    let linked = 0;
    let skipped = 0;
    await this.db.transaction(async (tx) => {
      for (const l of links) {
        if (!UUID.test(l.userId ?? '')) {
          skipped++;
          continue;
        }
        const rows = await tx
          .update(users)
          .set({ externalId: l.externalId ?? null, updatedAt: new Date() })
          .where(
            and(
              eq(users.id, l.userId),
              eq(users.companyId, conn.companyId),
              sql`${users.companyRoleId} NOT IN (
                SELECT ${companyRoles.id} FROM ${companyRoles}
                 WHERE ${companyRoles.companyId} = ${conn.companyId}
                   AND ${companyRoles.name} = ${OWNER}
              )`,
            ),
          )
          .returning({ id: users.id })
          .execute();
        if (rows.length) linked++;
        else skipped++;
      }
    });
    return { linked, skipped };
  }

  /**
   * Someone has left. In one transaction: switched off, store access
   * removed, signed out everywhere, and their open deals and follow-ups
   * handed to the person named, or to the owner when that's nobody or
   * not an active colleague. Someone already switched off gets the same
   * answer with nothing moved, so a repeat does no harm.
   */
  async offboard(
    conn: CentahrConnection,
    userId: string,
    input: {
      handoverToUserId?: string | null;
      reason?: string;
      effectiveAt?: string;
    },
  ) {
    const leaver = await this.member(this.db, conn.companyId, userId);
    if (leaver.roleName === OWNER) throw ownerProtected();
    if (!leaver.isActive) {
      return { openDeals: 0, openFollowUps: 0, handedTo: null };
    }

    const result = await this.db.transaction(async (tx) => {
      const to = await this.handoverTarget(
        tx,
        conn.companyId,
        userId,
        input.handoverToUserId ?? null,
      );

      const open = (await tx
        .select({ id: deals.id, version: deals.version })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(
          and(
            eq(deals.companyId, conn.companyId),
            eq(deals.ownerUserId, userId),
            isNull(deals.archivedAt),
            inArray(pipelineStages.type, [...LIVE_STAGES]),
          ),
        )
        .for('update', { of: deals })
        .execute()) as { id: string; version: number }[];

      const now = new Date();
      const names = await personNames(tx, [userId, to?.id]);
      const leaverName = names.get(userId) ?? leaver.email;

      if (to && open.length) {
        for (const d of open) {
          await tx
            .update(deals)
            .set({
              ownerUserId: to.id,
              version: d.version + 1,
              updatedAt: now,
            })
            .where(eq(deals.id, d.id))
            .execute();
          // The new owner isn't also listed as someone on the deal.
          await removeCollaborator(tx, d.id, to.id);
        }
        await tx
          .insert(dealActivities)
          .values(
            open.map((d) => ({
              companyId: conn.companyId,
              dealId: d.id,
              type: 'field_change' as const,
              occurredAt: now,
              createdByUserId: null,
              meta: {
                field: 'ownerUserId',
                from: userId,
                to: to.id,
                fromName: leaverName,
                toName: names.get(to.id) ?? null,
                reason: 'left',
                source: 'centahr',
              },
            })),
          )
          .execute();
      }

      const movedFollowUps = to
        ? ((await tx
            .update(dealActivities)
            .set({ assignedToUserId: to.id, updatedAt: now })
            .where(
              and(
                eq(dealActivities.companyId, conn.companyId),
                eq(dealActivities.type, 'follow_up'),
                eq(dealActivities.assignedToUserId, userId),
                isNull(dealActivities.doneAt),
                isNull(dealActivities.cancelledAt),
              ),
            )
            .returning({ id: dealActivities.id })
            .execute()) as { id: string }[])
        : [];

      await tx
        .update(users)
        .set({ isActive: false, updatedAt: now })
        .where(eq(users.id, userId))
        .execute();
      await tx
        .update(userStoreAccess)
        .set({ isActive: false })
        .where(eq(userStoreAccess.userId, userId))
        .execute();
      await tx
        .update(sessions)
        .set({ isRevoked: true })
        .where(eq(sessions.userId, userId))
        .execute();

      const moved = to ? open.length + movedFollowUps.length : 0;
      return {
        leaverName,
        dealIds: to ? open.map((d) => d.id) : [],
        openDeals: to ? open.length : 0,
        openFollowUps: movedFollowUps.length,
        handedTo:
          to && moved
            ? { userId: to.id, name: names.get(to.id) ?? to.email }
            : null,
      };
    });

    // After the switch-off has committed, as setUserActive does: their
    // cached permissions go, and so do their phones' push tokens.
    await this.forgetPermissions(conn.companyId, userId);
    await this.db
      .delete(deviceTokens)
      .where(eq(deviceTokens.userId, userId))
      .execute();

    if (result.handedTo) {
      await this.notifier.leaverHandedOver({
        companyId: conn.companyId,
        leaverName: result.leaverName,
        dealIds: result.dealIds,
        followUps: result.openFollowUps,
        userId: result.handedTo.userId,
      });
    }
    await this.log(
      conn,
      'update',
      userId,
      `${result.leaverName} left (from CentaHR): access ended` +
        (result.handedTo
          ? `; ${result.openDeals} deals and ${result.openFollowUps} follow-ups handed to ${result.handedTo.name}`
          : ''),
      {
        reason: input.reason ?? 'left',
        effectiveAt: input.effectiveAt ?? null,
      },
    );

    return {
      openDeals: result.openDeals,
      openFollowUps: result.openFollowUps,
      handedTo: result.handedTo,
    };
  }

  // ------------------------------------------------------------- helpers

  /** The person, in this company, or 404 (CentaHR then ends the link). */
  private async member(tx: TxOrDb, companyId: string, userId: string) {
    if (!UUID.test(userId ?? '')) throw personNotFound();
    const [row] = await tx
      .select({
        id: users.id,
        email: users.email,
        isActive: users.isActive,
        roleName: companyRoles.name,
      })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(and(eq(users.id, userId), eq(users.companyId, companyId)))
      .limit(1)
      .execute();
    if (!row) throw personNotFound();
    return row as {
      id: string;
      email: string;
      isActive: boolean;
      roleName: string;
    };
  }

  private async countOpenWork(tx: TxOrDb, companyId: string, userId: string) {
    const [d] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(deals)
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .where(
        and(
          eq(deals.companyId, companyId),
          eq(deals.ownerUserId, userId),
          isNull(deals.archivedAt),
          inArray(pipelineStages.type, [...LIVE_STAGES]),
        ),
      )
      .execute();
    const [f] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(dealActivities)
      .where(
        and(
          eq(dealActivities.companyId, companyId),
          eq(dealActivities.type, 'follow_up'),
          eq(dealActivities.assignedToUserId, userId),
          isNull(dealActivities.doneAt),
          isNull(dealActivities.cancelledAt),
        ),
      )
      .execute();
    return { openDeals: Number(d?.n ?? 0), openFollowUps: Number(f?.n ?? 0) };
  }

  /**
   * Who takes a leaver's work: the person named, while they're an active
   * colleague, else the company's longest-standing active owner.
   */
  private async handoverTarget(
    tx: TxOrDb,
    companyId: string,
    leaverId: string,
    namedId: string | null,
  ): Promise<{ id: string; email: string } | null> {
    if (namedId && UUID.test(namedId) && namedId !== leaverId) {
      const [named] = await tx
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(
          and(
            eq(users.id, namedId),
            eq(users.companyId, companyId),
            eq(users.isActive, true),
          ),
        )
        .limit(1)
        .execute();
      if (named) return named;
    }
    const [owner] = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.isActive, true),
          eq(companyRoles.name, OWNER),
          ne(users.id, leaverId),
        ),
      )
      .orderBy(asc(users.createdAt))
      .limit(1)
      .execute();
    return owner ?? null;
  }

  /** The role by its name, never owner, or 422. */
  private async roleId(tx: TxOrDb, companyId: string, name: string) {
    const wanted = (name ?? '').trim();
    if (wanted === OWNER) {
      throw invalidValue("CentaHR can't make anyone an owner on SalesCenta.");
    }
    const [role] = await tx
      .select({ id: companyRoles.id })
      .from(companyRoles)
      .where(
        and(
          eq(companyRoles.companyId, companyId),
          eq(companyRoles.name, wanted),
        ),
      )
      .limit(1)
      .execute();
    if (!role) {
      throw invalidValue(
        `"${wanted}" isn't a role in this company on SalesCenta.`,
      );
    }
    return role.id as string;
  }

  /** The stores, each one of the company's own, or 422. */
  private async checkStores(tx: TxOrDb, companyId: string, ids: string[]) {
    const wanted = [...new Set(ids ?? [])];
    if (!wanted.length) return [];
    if (wanted.some((id) => !UUID.test(id))) {
      throw invalidValue(
        "One of the stores isn't in this company on SalesCenta.",
      );
    }
    const live = new Set(
      (await this.liveStores(tx, companyId)).map((s) => s.id as string),
    );
    if (wanted.some((id) => !live.has(id))) {
      throw invalidValue(
        "One of the stores isn't in this company on SalesCenta.",
      );
    }
    return wanted;
  }

  private liveStores(tx: TxOrDb, companyId: string) {
    return tx
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(
        and(
          eq(stores.companyId, companyId),
          eq(stores.isActive, true),
          isNull(stores.deletedAt),
        ),
      )
      .orderBy(asc(stores.createdAt))
      .execute() as Promise<{ id: string; name: string }[]>;
  }

  /** Exactly these stores, as the admin's store picker sets them. */
  private async setStores(
    tx: TxOrDb,
    userId: string,
    storeIds: string[],
    grantedBy: string | null,
  ) {
    await tx
      .update(userStoreAccess)
      .set({ isActive: false })
      .where(eq(userStoreAccess.userId, userId))
      .execute();
    if (!storeIds.length) return;
    await tx
      .insert(userStoreAccess)
      .values(storeIds.map((storeId) => ({ userId, storeId, grantedBy })))
      .onConflictDoUpdate({
        target: [userStoreAccess.userId, userStoreAccess.storeId],
        set: { isActive: true, grantedBy, grantedAt: new Date() },
      })
      .execute();
  }

  private async storeAccessOf(tx: TxOrDb, userIds: string[]) {
    const map = new Map<string, string[]>();
    if (!userIds.length) return map;
    const rows = (await tx
      .select({
        userId: userStoreAccess.userId,
        storeId: userStoreAccess.storeId,
      })
      .from(userStoreAccess)
      .innerJoin(stores, eq(stores.id, userStoreAccess.storeId))
      .where(
        and(
          inArray(userStoreAccess.userId, userIds),
          eq(userStoreAccess.isActive, true),
          isNull(stores.deletedAt),
        ),
      )
      .execute()) as { userId: string; storeId: string }[];
    for (const r of rows) {
      map.set(r.userId, [...(map.get(r.userId) ?? []), r.storeId]);
    }
    return map;
  }

  /**
   * A seat on the company's plan, as accepting an invitation checks:
   * someone switched on counts against it. Over the limit is 422, which
   * CentaHR shows to HR rather than retrying.
   */
  private async checkSeat(companyId: string) {
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub?.plan || (await isDemoCompany(this.db, companyId))) return;
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.isActive, true)))
      .execute();
    try {
      assertWithinQuota({
        quota: 'maxTeamMembers',
        current: count,
        limit: sub.plan.features.maxTeamMembers,
        currentPlan: sub.plan.name,
        message: `The ${sub.plan.name} plan on SalesCenta is limited to ${sub.plan.features.maxTeamMembers} team members. The owner can upgrade to add more.`,
      });
    } catch (err) {
      if (err instanceof ForbiddenException) {
        const res = err.getResponse() as any;
        throw invalidValue(
          typeof res === 'object' && res?.message ? res.message : err.message,
        );
      }
      throw err;
    }
  }

  private async invite(
    conn: CentahrConnection,
    p: {
      email: string;
      name: string;
      companyRoleId: string;
      storeIds: string[];
    },
  ) {
    const [company] = await this.db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, conn.companyId))
      .limit(1)
      .execute();
    await this.invitations.sendInvite({
      companyId: conn.companyId,
      companyName: company?.name ?? 'SalesCenta',
      email: p.email,
      name: p.name,
      companyRoleId: p.companyRoleId,
      storeIds: p.storeIds,
      invitedBy: conn.approvedByUserId,
    });
  }

  /** As editUserRole and setUserActive do after a change. */
  private async forgetPermissions(companyId: string, userId: string) {
    await this.cache.del(`user_permissions:${companyId}:${userId}`);
    await this.cache.bumpCompanyVersion(companyId);
  }

  /**
   * In the company's audit log under the owner who approved the
   * connection, marked as CentaHR's doing.
   */
  private async log(
    conn: CentahrConnection,
    action: 'create' | 'update',
    userId: string,
    details: string,
    extra: Record<string, unknown> = {},
  ) {
    if (!conn.approvedByUserId) return;
    await this.audit.logAction({
      action,
      entity: 'user',
      entityId: userId,
      userId: conn.approvedByUserId,
      companyId: conn.companyId,
      details,
      changes: { via: 'centahr', ...extra },
    });
  }
}
