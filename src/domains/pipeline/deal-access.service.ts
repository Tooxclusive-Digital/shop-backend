import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, or, SQL, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companyRolePermissions,
  dealCollaborators,
  deals,
  permissions,
  userStoreAccess,
  users,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';

export type DealActor = Pick<User, 'id' | 'companyId' | 'permissions'>;

// A transaction or the pool, as elsewhere in the codebase.
export type TxOrDb = db | any;

/** Whether this person has been added to the deal in the query. */
export function onDeal(userId: string): SQL {
  // Aliased, with only the outer deal's id unqualified-safe: the table
  // has no "id" of its own for it to be mistaken for.
  return sql`EXISTS (
    SELECT 1 FROM ${dealCollaborators} AS dc
    WHERE dc.deal_id = ${deals.id} AND dc.user_id = ${userId}
  )`;
}

const personName = sql<
  string | null
>`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`;

/**
 * Who can see a deal. One scope, used by every deal query, list and
 * reminder, so no screen can show a deal another would hide.
 *
 * A person sees a deal when they work in its store (an active row in
 * user_store_access) and one of: their role has deals.read_all, they own
 * the deal, or they've been added to it.
 */
@Injectable()
export class DealAccessService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  canReadAll(actor: DealActor) {
    return actor.permissions.includes('deals.read_all');
  }

  private activeStoreIds(actor: DealActor) {
    return this.db
      .select({ storeId: userStoreAccess.storeId })
      .from(userStoreAccess)
      .where(
        and(
          eq(userStoreAccess.userId, actor.id),
          eq(userStoreAccess.isActive, true),
        ),
      );
  }

  /** The deals this person may see, as a where clause. */
  scope(actor: DealActor): SQL {
    const clauses: SQL[] = [
      eq(deals.companyId, actor.companyId),
      inArray(deals.storeId, this.activeStoreIds(actor)),
    ];
    if (!this.canReadAll(actor)) {
      clauses.push(or(eq(deals.ownerUserId, actor.id), onDeal(actor.id))!);
    }
    return and(...clauses)!;
  }

  /** Adding and removing people: the deal's owner, or a manager. */
  canManagePeople(
    actor: DealActor,
    deal: Pick<typeof deals.$inferSelect, 'ownerUserId'>,
  ) {
    return this.canReadAll(actor) || deal.ownerUserId === actor.id;
  }

  /**
   * People who can work on deals in a store: active, a role with
   * deals.read, and access to the store. Who a deal can be handed to,
   * and who can be added to one.
   */
  assignableQuery(companyId: string, storeId: string) {
    return this.db
      .selectDistinct({
        id: users.id,
        name: personName,
        email: users.email,
        avatar: users.avatar,
      })
      .from(users)
      .innerJoin(
        companyRolePermissions,
        eq(companyRolePermissions.companyRoleId, users.companyRoleId),
      )
      .innerJoin(
        permissions,
        and(
          eq(permissions.id, companyRolePermissions.permissionId),
          eq(permissions.key, 'deals.read'),
        ),
      )
      .innerJoin(
        userStoreAccess,
        and(
          eq(userStoreAccess.userId, users.id),
          eq(userStoreAccess.storeId, storeId),
          eq(userStoreAccess.isActive, true),
        ),
      )
      .where(and(eq(users.companyId, companyId), eq(users.isActive, true)));
  }

  async assertAssignable(companyId: string, storeId: string, userId: string) {
    const rows = await this.assignableQuery(companyId, storeId)
      .execute()
      .then((r) => r.filter((u) => u.id === userId));
    if (!rows.length) {
      throw new BadRequestException(
        "That person can't work on deals in this store. Check their role and store access.",
      );
    }
  }

  async hasStoreAccess(actor: DealActor, storeId: string) {
    const [row] = await this.db
      .select({ id: userStoreAccess.id })
      .from(userStoreAccess)
      .where(
        and(
          eq(userStoreAccess.userId, actor.id),
          eq(userStoreAccess.storeId, storeId),
          eq(userStoreAccess.isActive, true),
        ),
      )
      .limit(1)
      .execute();
    return !!row;
  }

  async assertStoreAccess(actor: DealActor, storeId: string) {
    if (!(await this.hasStoreAccess(actor, storeId))) {
      throw new ForbiddenException("You don't work in this store");
    }
  }

  /**
   * A deal this person may see, or 404. Not 403: whether a deal exists
   * is itself something a person outside it shouldn't learn.
   */
  async getVisibleDeal(
    actor: DealActor,
    dealId: string,
    opts: { tx?: TxOrDb; forUpdate?: boolean } = {},
  ): Promise<typeof deals.$inferSelect> {
    const tx = opts.tx ?? this.db;
    let query = tx
      .select()
      .from(deals)
      .where(and(eq(deals.id, dealId), this.scope(actor)))
      .limit(1);
    // Moves and edits lock the row, so two people dragging one card
    // queue rather than both reading the same "before".
    if (opts.forUpdate) query = query.for('update');

    const [deal] = await query.execute();
    if (!deal) throw new NotFoundException('Deal not found');
    return deal;
  }
}
