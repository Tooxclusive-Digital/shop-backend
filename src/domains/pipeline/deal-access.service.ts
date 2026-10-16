import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, SQL } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { deals, userStoreAccess } from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';

export type DealActor = Pick<User, 'id' | 'companyId' | 'permissions'>;

// A transaction or the pool, as elsewhere in the codebase.
export type TxOrDb = db | any;

/**
 * Who can see a deal. One scope, used by every deal query, list and (from
 * stage 2) reminder, so no screen can show a deal another would hide.
 *
 * A person sees a deal when they work in its store (an active row in
 * user_store_access) and either their role has deals.read_all or they
 * own the deal. Stage 3 adds a third way in: being a collaborator.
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
      clauses.push(eq(deals.ownerUserId, actor.id));
    }
    return and(...clauses)!;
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
