import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  dealActivities,
  dealCollaborators,
  users,
} from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';

/**
 * People on a deal besides its owner. Everything that adds or removes one
 * goes through here, inside the caller's transaction, like follow-ups do.
 */

const personName = sql<
  string | null
>`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`;

/** Adds someone; false when they were already on the deal. */
export async function addCollaborator(
  tx: TxOrDb,
  p: { dealId: string; userId: string; addedByUserId: string | null },
): Promise<boolean> {
  const rows = await tx
    .insert(dealCollaborators)
    .values(p)
    .onConflictDoNothing()
    .returning({ userId: dealCollaborators.userId })
    .execute();
  return rows.length > 0;
}

/** Takes someone off; false when they weren't on it. */
export async function removeCollaborator(
  tx: TxOrDb,
  dealId: string,
  userId: string,
): Promise<boolean> {
  const rows = await tx
    .delete(dealCollaborators)
    .where(
      and(
        eq(dealCollaborators.dealId, dealId),
        eq(dealCollaborators.userId, userId),
      ),
    )
    .returning({ userId: dealCollaborators.userId })
    .execute();
  return rows.length > 0;
}

export async function isCollaborator(
  tx: TxOrDb,
  dealId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ userId: dealCollaborators.userId })
    .from(dealCollaborators)
    .where(
      and(
        eq(dealCollaborators.dealId, dealId),
        eq(dealCollaborators.userId, userId),
      ),
    )
    .limit(1)
    .execute();
  return !!row;
}

/** The deal's people, in the order they were added. */
export async function listCollaborators(tx: TxOrDb, dealId: string) {
  const rows = await tx
    .select({
      id: users.id,
      name: personName,
      email: users.email,
      avatar: users.avatar,
      addedAt: dealCollaborators.createdAt,
    })
    .from(dealCollaborators)
    .innerJoin(users, eq(users.id, dealCollaborators.userId))
    .where(eq(dealCollaborators.dealId, dealId))
    .orderBy(asc(dealCollaborators.createdAt))
    .execute();
  return (
    rows as {
      id: string;
      name: string | null;
      email: string;
      avatar: string | null;
      addedAt: Date;
    }[]
  ).map((r) => ({
    id: r.id,
    name: r.name ?? r.email,
    email: r.email,
    avatar: r.avatar,
    addedAt: r.addedAt,
  }));
}

/** Names for the timeline, which keeps them as they were. */
export async function personNames(
  tx: TxOrDb,
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (!wanted.length) return new Map();
  const rows = await tx
    .select({ id: users.id, name: personName, email: users.email })
    .from(users)
    .where(inArray(users.id, wanted))
    .execute();
  return new Map(
    (rows as { id: string; name: string | null; email: string }[]).map((r) => [
      r.id,
      r.name ?? r.email,
    ]),
  );
}

/** A "who's on this deal" line on the timeline. */
export async function logPeopleChange(
  tx: TxOrDb,
  p: {
    companyId: string;
    dealId: string;
    actorId: string;
    change: 'added' | 'removed';
    person: { id: string; name: string };
  },
) {
  await tx
    .insert(dealActivities)
    .values({
      companyId: p.companyId,
      dealId: p.dealId,
      type: 'field_change',
      createdByUserId: p.actorId,
      meta: { field: 'collaborators', [p.change]: p.person },
    })
    .execute();
}
