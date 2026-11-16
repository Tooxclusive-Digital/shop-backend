// src/modules/inventory/inventory-transfers.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or, desc, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  inventoryTransfers,
  inventoryTransferItems,
  inventoryLocations,
  products,
  productVariants,
  auditLogs,
  users,
  inventoryItems,
  stores,
  userStoreAccess,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateTransferInput } from '../input/create-transfer.type';
import { UpdateTransferStatusInput } from '../input/update-transfer-status.type';
import { InventoryLocationsService } from './inventory-locations.service';
import { InventoryStockService } from './inventory-stock.service';
import { InventoryLedgerService } from './inventory-ledger.service';
import { UpdateTransferItemsInput } from '../input/update-transfer-items.type';
import { alias } from 'drizzle-orm/pg-core';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import type { NotificationType } from 'src/domains/notification/input/create-notification.type';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import {
  DispatchTransferInput,
  ReceiveTransferInput,
  RequestTransferInput,
  ResolveTransferInput,
  TransferReasonInput,
} from '../input/transfer-steps.type';
import { TransferStoreMatchingService } from './transfer-store-matching.service';
import {
  isBrowser,
  isLegacyApp,
} from 'src/infrastructure/app-version/app-version';

export type TransferStatus =
  | 'requested'
  | 'pending'
  | 'in_transit'
  | 'partially_received'
  | 'completed'
  | 'cancelled';

/** As the admin shows them. */
const STATUS_LABEL: Record<string, string> = {
  requested: 'a request',
  pending: 'a draft',
  in_transit: 'in transit',
  partially_received: 'partly received',
  completed: 'received',
  cancelled: 'cancelled',
};

/** Who is doing a step, and from where (an app that doesn't send its
 *  version is told apart by its User-Agent, see isLegacyApp). */
export type TransferActor = { user: User; ip?: string; userAgent?: string };

type InventoryTransferRow = typeof inventoryTransfers.$inferSelect;
type InventoryTransferItemRow = typeof inventoryTransferItems.$inferSelect;

/** What hasn't arrived and isn't settled: what a manager can still write
 *  off or return. Damaged units are part of it until settled. */
function shortfallOf(l: InventoryTransferItemRow) {
  return (
    l.quantityDispatched -
    l.quantityReceived -
    l.quantityWrittenOff -
    l.quantityReturned
  );
}

/** What can still be counted in on a receipt: the shortfall less damaged
 *  units already reported and not yet settled (settling takes damaged
 *  units first). */
function stillExpectedOf(l: InventoryTransferItemRow) {
  const settled = l.quantityWrittenOff + l.quantityReturned;
  const openDamaged = Math.max(0, l.quantityDamaged - settled);
  return Math.max(0, shortfallOf(l) - openDamaged);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type QtyLine = {
  productVariantId: string;
  quantity: number;
  /** Store to store: the destination store's variant. */
  toVariantId?: string | null;
};

export type TransferActivityItemChange = {
  productVariantId: string;
  productName: string | null;
  variantTitle: string | null;
  sku: string | null;
  /** 0 when the line was added; null when the earlier list isn't on record. */
  before: number | null;
  /** 0 when the line was removed. */
  after: number;
};

export type TransferActivity = {
  id: string;
  at: Date;
  /** The person's name; null once their account is gone. */
  by: string | null;
  kind: 'created' | 'status' | 'items' | 'updated';
  /** The step it was (requested, accepted, declined, dispatched, received,
   *  resolved, cancelled, recalled); null on entries from before the steps. */
  step: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  /** The note given when it was created or its status changed. */
  note: string | null;
  /** On 'created', the lines it started with; on 'items', what changed. */
  itemChanges: TransferActivityItemChange[];
};

/** Quantity per variant from an audit entry's item list, as the service
 *  saves it: duplicate lines summed, empty ones dropped. Null when the
 *  entry carries no list. */
function transferLines(raw: unknown): Map<string, number> | null {
  if (!Array.isArray(raw)) return null;
  const lines = new Map<string, number>();
  for (const it of raw) {
    const id: unknown = it?.productVariantId;
    const qty = Number(it?.quantity ?? 0);
    if (typeof id !== 'string' || !Number.isFinite(qty) || qty <= 0) continue;
    lines.set(id, (lines.get(id) ?? 0) + qty);
  }
  return lines;
}

/** The lines that differ between two lists. With no earlier list to go
 *  on, every line of the new one is reported with an unknown `before`. */
function diffTransferLines(
  prev: Map<string, number> | null,
  next: Map<string, number>,
) {
  const ids = new Set([...(prev?.keys() ?? []), ...next.keys()]);
  const out: {
    productVariantId: string;
    before: number | null;
    after: number;
  }[] = [];
  for (const id of ids) {
    const before = prev ? (prev.get(id) ?? 0) : null;
    const after = next.get(id) ?? 0;
    if (before === after) continue;
    out.push({ productVariantId: id, before, after });
  }
  return out;
}

@Injectable()
export class InventoryTransfersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly locationsService: InventoryLocationsService,
    private readonly stockService: InventoryStockService,
    private readonly ledger: InventoryLedgerService,
    private readonly locationAccess: LocationAccessService,
    private readonly storeMatching: TransferStoreMatchingService,
    private readonly notifications?: NotificationsService,
  ) {}

  // -------------------------------------------------------------------
  // Notifications: to the people at the location that acts next, never
  // the whole store (docs/transfers/plan.md). Fire and forget, like the
  // others: a failed notification never fails the step.
  // -------------------------------------------------------------------

  /**
   * Active people who work at a location (user_locations) and whose role
   * has the permission; with withManagers, also those whose role works at
   * every location (owners, managers) and has it. Not the person who did
   * the step.
   */
  private async peopleAt(
    companyId: string,
    locationId: string,
    permission: string,
    actorId: string,
    withManagers = false,
  ): Promise<string[]> {
    const rows = await this.db.execute(sql`
      select distinct u.id
        from users u
        join company_role_permissions crp on crp.company_role_id = u.company_role_id
        join permissions p on p.id = crp.permission_id and p.key = ${permission}
       where u.company_id = ${companyId}
         and u.is_active
         and u.id <> ${actorId}
         and (
           exists (select 1 from user_locations ul
                    where ul.user_id = u.id and ul.location_id = ${locationId})
           or (${withManagers} and exists (
                 select 1 from company_role_permissions crp2
                   join permissions p2 on p2.id = crp2.permission_id
                  where crp2.company_role_id = u.company_role_id
                    and p2.key = 'locations.all'))
         )`);
    const list = ((rows as any).rows ?? rows) as { id: string }[];
    return list.map((r) => r.id);
  }

  private async storeOf(locationId: string) {
    const loc = await this.db.query.inventoryLocations.findFirst({
      columns: { storeId: true },
      where: eq(inventoryLocations.id, locationId),
    });
    return loc?.storeId ?? null;
  }

  private notify(
    companyId: string,
    userIds: string[],
    storeId: string | null,
    type: NotificationType,
    title: string,
    body: string,
    transferId: string,
  ) {
    if (!this.notifications) return;
    for (const userId of new Set(userIds)) {
      void this.notifications
        .create({
          companyId,
          storeId,
          userId,
          type,
          title,
          body,
          data: { transferId },
          channel: 'both',
        })
        .catch(() => undefined);
    }
  }

  /** After a step: tell whoever acts next. Errors are swallowed. */
  private async notifyAfter(
    companyId: string,
    transferId: string,
    step: 'requested' | 'declined' | 'dispatched' | 'received',
    actor: TransferActor,
    reason?: string,
  ) {
    try {
      const t = await this.getTransferById(companyId, transferId);
      const who =
        [actor.user.firstName, actor.user.lastName].filter(Boolean).join(' ') ||
        'Someone';
      const from = t.fromLocationName ?? 'the origin';
      const to = t.toLocationName ?? 'the destination';
      const units = t.items.reduce(
        (n, l) =>
          n + (step === 'dispatched' ? l.quantityDispatched : l.quantity),
        0,
      );

      if (step === 'requested') {
        const people = await this.peopleAt(
          companyId,
          t.fromLocationId,
          'inventory.transfers.dispatch',
          actor.user.id,
          true,
        );
        this.notify(
          companyId,
          people,
          t.fromStoreId,
          'transfer_requested',
          `Stock requested for ${to}`,
          `${who} is asking for ${plural(units, 'unit')} from ${from}.`,
          transferId,
        );
      } else if (step === 'declined') {
        if (t.requestedBy && t.requestedBy !== actor.user.id) {
          this.notify(
            companyId,
            [t.requestedBy],
            t.toStoreId,
            'transfer_declined',
            `Your request from ${from} was declined`,
            reason?.trim() || `${who} declined it.`,
            transferId,
          );
        }
      } else if (step === 'dispatched') {
        const people = await this.peopleAt(
          companyId,
          t.toLocationId,
          'inventory.transfers.receive',
          actor.user.id,
        );
        this.notify(
          companyId,
          people,
          t.toStoreId,
          'transfer_dispatched',
          `Stock on its way to ${to}`,
          `${plural(units, 'unit')} from ${from}, sent by ${who}.`,
          transferId,
        );
      } else if (step === 'received' && t.status === 'partially_received') {
        const short = t.items.reduce((n, l) => n + l.quantityShortfall, 0);
        const damaged = t.items.reduce((n, l) => n + l.quantityDamaged, 0);
        if (!short) return;
        const people = await this.peopleAt(
          companyId,
          t.fromLocationId,
          'inventory.transfers.resolve',
          actor.user.id,
          true,
        );
        this.notify(
          companyId,
          people,
          t.fromStoreId,
          'transfer_received_short',
          `Transfer to ${to} arrived short`,
          `${plural(short, 'unit')} not received${damaged ? ` (${damaged} damaged)` : ''}. Settle it on the transfer.`,
          transferId,
        );
      }
    } catch {
      // Never fail the step over a notification.
    }
  }

  private computeSellable(row: any) {
    const available = Number(row?.available ?? 0);
    const reserved = Number(row?.reserved ?? 0);
    const safety = Number(row?.safetyStock ?? 0);
    return available - reserved - safety;
  }

  private normalizeTransferItems(items: QtyLine[]): QtyLine[] {
    const map = new Map<string, number>();
    const toVariant = new Map<string, string>();
    for (const it of items ?? []) {
      const qty = Number(it.quantity ?? 0);
      if (!it.productVariantId) continue;
      if (!Number.isFinite(qty) || qty <= 0) continue;

      map.set(it.productVariantId, (map.get(it.productVariantId) ?? 0) + qty);
      if (it.toVariantId && !toVariant.has(it.productVariantId)) {
        toVariant.set(it.productVariantId, it.toVariantId);
      }
    }
    return Array.from(map.entries()).map(([productVariantId, quantity]) => ({
      productVariantId,
      quantity,
      toVariantId: toVariant.get(productVariantId) ?? null,
    }));
  }

  /**
   * Each line's variant at the destination. Within one store there's
   * none. Into another store: the one picked (it must be that store's),
   * else the one kept from before (an edit), else a match; left null when
   * there's no match, for dispatch to create.
   */
  private async withDestinationVariants(
    companyId: string,
    fromLocationId: string,
    toLocationId: string,
    items: QtyLine[],
    kept: Map<string, string | null> = new Map(),
  ): Promise<QtyLine[]> {
    const { toStoreId, crossStore } = await this.storeMatching.storesOf(
      companyId,
      fromLocationId,
      toLocationId,
    );
    if (!crossStore) return items.map((i) => ({ ...i, toVariantId: null }));

    const picked = items
      .map((i) => i.toVariantId)
      .filter((id): id is string => !!id);
    await this.storeMatching.assertInStore(companyId, picked, toStoreId);

    const resolved = items.map((i) => ({
      ...i,
      toVariantId: i.toVariantId ?? kept.get(i.productVariantId) ?? null,
    }));
    const open = resolved
      .filter((i) => !i.toVariantId)
      .map((i) => i.productVariantId);
    if (!open.length) return resolved;
    const matches = await this.storeMatching.match(companyId, open, toStoreId);
    return resolved.map((i) => ({
      ...i,
      toVariantId:
        i.toVariantId ?? matches.get(i.productVariantId)?.variantId ?? null,
    }));
  }

  /**
   * Store to store, at dispatch (or a receipt of a transfer that never
   * dispatched): lines still without a destination variant get a Draft
   * copy in the destination store, and every line's match is saved for
   * next time. Mutates the lines' toVariantId.
   */
  private async ensureDestinationVariants(
    tx: db,
    companyId: string,
    transfer: InventoryTransferRow,
    lines: InventoryTransferItemRow[],
  ) {
    const { toStoreId, crossStore } = await this.storeMatching.storesOf(
      companyId,
      transfer.fromLocationId,
      transfer.toLocationId,
      tx,
    );
    if (!crossStore) return;

    const missing = lines.filter((l) => !l.toVariantId);
    const created = await this.storeMatching.copyIntoStore(
      tx,
      companyId,
      toStoreId,
      missing.map((l) => l.productVariantId),
    );
    for (const line of missing) {
      const id = created.get(line.productVariantId);
      if (!id) continue;
      line.toVariantId = id;
      line.toVariantCreated = true;
      await tx
        .update(inventoryTransferItems)
        .set({ toVariantId: id, toVariantCreated: true })
        .where(eq(inventoryTransferItems.id, line.id))
        .execute();
    }
    await this.storeMatching.saveLinks(
      tx,
      companyId,
      toStoreId,
      lines
        .filter((l) => l.toVariantId && !l.toVariantCreated)
        .map((l) => ({
          fromVariantId: l.productVariantId,
          toVariantId: l.toVariantId!,
        })),
    );
  }

  /**
   * Store to store: the step's person must work in that store as well as
   * at the location (owners and managers pass the location check
   * everywhere, not the store one). An app that doesn't send its version
   * is exempt, as with locations.
   */
  private async assertWorksInStore(
    actor: TransferActor,
    storeId: string | null,
  ) {
    if (!storeId || isLegacyApp(actor.userAgent)) return;
    const [row] = await this.db
      .select({ id: userStoreAccess.id })
      .from(userStoreAccess)
      .where(
        and(
          eq(userStoreAccess.userId, actor.user.id),
          eq(userStoreAccess.storeId, storeId),
          eq(userStoreAccess.isActive, true),
        ),
      )
      .limit(1)
      .execute();
    if (!row) {
      throw new ForbiddenException("You don't work in the store this is for.");
    }
  }

  /**
   * Every active location in the company, with its store: the far end of
   * a transfer (where it goes, or where a request asks from) can be any
   * of them. Not limited to the person's own stores or locations: the
   * people there do that end's step, and each step checks they work
   * there (docs/transfers/plan.md, phase 3).
   */
  async listTransferPlaces(companyId: string) {
    return this.db
      .select({
        id: inventoryLocations.id,
        name: inventoryLocations.name,
        type: inventoryLocations.type,
        storeId: inventoryLocations.storeId,
        storeName: stores.name,
      })
      .from(inventoryLocations)
      .innerJoin(stores, eq(stores.id, inventoryLocations.storeId))
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.isActive, true),
          isNull(inventoryLocations.deletedAt),
          isNull(stores.deletedAt),
        ),
      )
      .orderBy(asc(stores.name), asc(inventoryLocations.name))
      .execute();
  }

  /** Lines of a transfer into another store, matched for the new-transfer
   *  page: each source variant and the destination variant, if any. */
  async matchForStores(
    companyId: string,
    fromLocationId: string,
    toLocationId: string,
    variantIds: string[],
  ) {
    const { toStoreId, crossStore } = await this.storeMatching.storesOf(
      companyId,
      fromLocationId,
      toLocationId,
    );
    if (!crossStore) {
      return { crossStore: false, toStoreId, lines: [] };
    }
    const matches = await this.storeMatching.match(
      companyId,
      variantIds,
      toStoreId,
    );
    const described = await this.storeMatching.describe(
      companyId,
      [...matches.values()].map((m) => m.variantId),
    );
    return {
      crossStore: true,
      toStoreId,
      lines: [...new Set(variantIds)].map((id) => {
        const m = matches.get(id);
        return {
          productVariantId: id,
          match: m
            ? { ...described.get(m.variantId), id: m.variantId, how: m.how }
            : null,
        };
      }),
    };
  }

  private async assertEnoughStockForTransfer(
    companyId: string,
    fromLocationId: string,
    items: QtyLine[],
  ) {
    const normalized = this.normalizeTransferItems(items);

    if (!normalized.length) {
      throw new BadRequestException('Transfer must have at least one item');
    }

    const variantIds = normalized.map((i) => i.productVariantId);

    const [rows, variantRows] = await Promise.all([
      this.db
        .select({
          productVariantId: inventoryItems.productVariantId,
          available: inventoryItems.available,
          reserved: inventoryItems.reserved,
          safetyStock: inventoryItems.safetyStock,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.locationId, fromLocationId),
            inArray(inventoryItems.productVariantId, variantIds),
          ),
        )
        .execute(),

      this.db
        .select({
          id: productVariants.id,
          title: productVariants.title,
          sku: productVariants.sku,
          productName: products.name,
        })
        .from(productVariants)
        .leftJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            eq(products.companyId, companyId),
          ),
        )
        .where(
          and(
            eq(productVariants.companyId, companyId),
            inArray(productVariants.id, variantIds),
          ),
        )
        .execute(),
    ]);

    const byVariant = new Map(rows.map((r) => [r.productVariantId, r]));
    const variantById = new Map(variantRows.map((v) => [v.id, v]));

    const errors: Array<{
      productVariantId: string;
      requested: number;
      available: number;
      shortage: number;
      productName: string | null;
      variantTitle: string | null;
      sku: string | null;
      label: string;
    }> = [];

    for (const line of normalized) {
      const row = byVariant.get(line.productVariantId);
      const sellable = this.computeSellable(row);

      if (sellable < line.quantity) {
        const v = variantById.get(line.productVariantId);
        errors.push({
          productVariantId: line.productVariantId,
          requested: line.quantity,
          available: sellable,
          shortage: line.quantity - sellable,
          productName: v?.productName ?? null,
          variantTitle: v?.title ?? null,
          sku: v?.sku ?? null,
          label: [v?.productName, v?.title].filter(Boolean).join(' — '),
        });
      }
    }

    if (errors.length) {
      throw new BadRequestException({
        message: errors
          .map(
            (e) =>
              `${e.label || e.productName || e.productVariantId}: requested ${e.requested}, only ${e.available} available (short by ${e.shortage})`,
          )
          .join(' | '),
      });
    }
    return normalized;
  }

  async createTransfer(
    companyId: string,
    dto: CreateTransferInput,
    user?: User,
    ip?: string,
  ) {
    if (dto.fromLocationId === dto.toLocationId) {
      throw new BadRequestException(
        'fromLocationId and toLocationId must differ',
      );
    }

    // ✅ validate BEFORE creating transfer
    const normalizedItems = await this.withDestinationVariants(
      companyId,
      dto.fromLocationId,
      dto.toLocationId,
      await this.assertEnoughStockForTransfer(
        companyId,
        dto.fromLocationId,
        dto.items ?? [],
      ),
    );

    const result = await this.db.transaction(async (tx) => {
      const [transfer] = await tx
        .insert(inventoryTransfers)
        .values({
          companyId,
          fromLocationId: dto.fromLocationId,
          toLocationId: dto.toLocationId,
          reference: dto.reference,
          notes: dto.notes,
          status: 'pending',
        })
        .returning()
        .execute();

      await tx
        .insert(inventoryTransferItems)
        .values(
          normalizedItems.map((item) => ({
            companyId,
            transferId: transfer.id,
            productVariantId: item.productVariantId,
            quantity: item.quantity,
            toVariantId: item.toVariantId ?? null,
          })),
        )
        .execute();

      const items = await tx.query.inventoryTransferItems.findMany({
        where: eq(inventoryTransferItems.transferId, transfer.id),
      });

      return { ...transfer, items };
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'inventory_transfer',
        entityId: result.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created inventory transfer',
        changes: {
          companyId,
          transferId: result.id,
          fromLocationId: dto.fromLocationId,
          toLocationId: dto.toLocationId,
          items: dto.items,
          // A later status change can replace the transfer's note.
          ...(dto.notes ? { notes: dto.notes } : {}),
        },
      });
    }

    return result;
  }

  async listTransfers(companyId: string, storeId?: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      // v6: store names, for transfers between stores.
      ['inventory', 'transfers', 'v6', storeId ?? 'all'],
      async () => {
        let allowedLocationIds: string[] | null = null;

        if (storeId) {
          const locs = await this.db
            .select({ id: inventoryLocations.id })
            .from(inventoryLocations)
            .where(
              and(
                eq(inventoryLocations.companyId, companyId),
                eq(inventoryLocations.storeId, storeId),
                eq(inventoryLocations.isActive, true),
              ),
            )
            .execute();

          const ids = locs.map((l) => l.id);
          if (ids.length === 0) return [];
          allowedLocationIds = ids;
        }

        const transfers = await this.db
          .select()
          .from(inventoryTransfers)
          .where(
            and(
              eq(inventoryTransfers.companyId, companyId),
              ...(allowedLocationIds
                ? [
                    or(
                      inArray(
                        inventoryTransfers.fromLocationId,
                        allowedLocationIds,
                      ),
                      inArray(
                        inventoryTransfers.toLocationId,
                        allowedLocationIds,
                      ),
                    ),
                  ]
                : []),
            ),
          )
          .orderBy(desc(inventoryTransfers.createdAt))
          .execute();

        if (transfers.length === 0) return [];

        const transferIds = transfers.map((t) => t.id);

        const items = await this.db
          .select({
            id: inventoryTransferItems.id,
            transferId: inventoryTransferItems.transferId,
            productVariantId: inventoryTransferItems.productVariantId,
            quantity: inventoryTransferItems.quantity,
            quantityDispatched: inventoryTransferItems.quantityDispatched,
            quantityReceived: inventoryTransferItems.quantityReceived,
            quantityDamaged: inventoryTransferItems.quantityDamaged,
            productName: products.name,
            variantTitle: productVariants.title,
            sku: productVariants.sku,
          })
          .from(inventoryTransferItems)
          .leftJoin(
            productVariants,
            and(
              eq(productVariants.id, inventoryTransferItems.productVariantId),
              eq(productVariants.companyId, companyId),
            ),
          )
          .leftJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.companyId, companyId),
            ),
          )
          .where(inArray(inventoryTransferItems.transferId, transferIds))
          .execute();

        const locationIds = Array.from(
          new Set(transfers.flatMap((t) => [t.fromLocationId, t.toLocationId])),
        );

        const locRows = await this.db
          .select({
            id: inventoryLocations.id,
            name: inventoryLocations.name,
            storeId: inventoryLocations.storeId,
            storeName: stores.name,
          })
          .from(inventoryLocations)
          .leftJoin(stores, eq(stores.id, inventoryLocations.storeId))
          .where(
            and(
              eq(inventoryLocations.companyId, companyId),
              inArray(inventoryLocations.id, locationIds),
            ),
          )
          .execute();

        const locNameById = new Map(locRows.map((l) => [l.id, l.name]));
        const locById = new Map(locRows.map((l) => [l.id, l]));

        const itemsByTransferId = new Map<string, typeof items>();
        for (const it of items) {
          const arr = itemsByTransferId.get(it.transferId) ?? [];
          arr.push(it);
          itemsByTransferId.set(it.transferId, arr);
        }

        return transfers.map((t) => {
          const its = itemsByTransferId.get(t.id) ?? [];
          const totalQty = its.reduce(
            (sum, x) => sum + Number(x.quantity ?? 0),
            0,
          );

          return {
            ...t,
            fromLocationName: locNameById.get(t.fromLocationId) ?? null,
            toLocationName: locNameById.get(t.toLocationId) ?? null,
            fromStoreId: locById.get(t.fromLocationId)?.storeId ?? null,
            toStoreId: locById.get(t.toLocationId)?.storeId ?? null,
            fromStoreName: locById.get(t.fromLocationId)?.storeName ?? null,
            toStoreName: locById.get(t.toLocationId)?.storeName ?? null,
            items: its.map((it) => ({
              id: it.id,
              productVariantId: it.productVariantId,
              quantity: it.quantity,
              quantityDispatched: it.quantityDispatched,
              quantityReceived: it.quantityReceived,
              quantityDamaged: it.quantityDamaged,
              productName: it.productName ?? null,
              variantTitle: it.variantTitle ?? null,
              sku: it.sku ?? null,
            })),
            itemsCount: its.length,
            totalQuantity: totalQty,
          };
        });
      },
    );
  }

  async getTransferById(companyId: string, transferId: string) {
    const fromLocation = alias(inventoryLocations, 'from_location');
    const toLocation = alias(inventoryLocations, 'to_location');
    const [transfer] = await this.db
      .select({
        id: inventoryTransfers.id,
        companyId: inventoryTransfers.companyId,
        fromLocationId: inventoryTransfers.fromLocationId,
        toLocationId: inventoryTransfers.toLocationId,
        reference: inventoryTransfers.reference,
        status: inventoryTransfers.status,
        notes: inventoryTransfers.notes,
        createdAt: inventoryTransfers.createdAt,
        updatedAt: inventoryTransfers.updatedAt,
        completedAt: inventoryTransfers.completedAt,
        requestedBy: inventoryTransfers.requestedBy,
        requestedAt: inventoryTransfers.requestedAt,
        dispatchedBy: inventoryTransfers.dispatchedBy,
        dispatchedAt: inventoryTransfers.dispatchedAt,
        receivedBy: inventoryTransfers.receivedBy,
        cancelledBy: inventoryTransfers.cancelledBy,
        cancelledAt: inventoryTransfers.cancelledAt,
        cancelReason: inventoryTransfers.cancelReason,
        stockOut: inventoryTransfers.stockOut,
        fromLocationName: fromLocation.name,
        toLocationName: toLocation.name,
        // "warehouse" | "store" | …: the transfer page's location icons.
        fromLocationType: fromLocation.type,
        toLocationType: toLocation.type,
        fromStoreId: fromLocation.storeId,
        toStoreId: toLocation.storeId,
      })
      .from(inventoryTransfers)
      .leftJoin(
        fromLocation,
        and(
          eq(fromLocation.id, inventoryTransfers.fromLocationId),
          eq(fromLocation.companyId, companyId),
        ),
      )
      .leftJoin(
        toLocation,
        and(
          eq(toLocation.id, inventoryTransfers.toLocationId),
          eq(toLocation.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(inventoryTransfers.companyId, companyId),
          eq(inventoryTransfers.id, transferId),
        ),
      )
      .execute();

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    const items = await this.db
      .select({
        id: inventoryTransferItems.id,
        transferId: inventoryTransferItems.transferId,
        productVariantId: inventoryTransferItems.productVariantId,
        quantity: inventoryTransferItems.quantity,
        quantityDispatched: inventoryTransferItems.quantityDispatched,
        quantityReceived: inventoryTransferItems.quantityReceived,
        quantityDamaged: inventoryTransferItems.quantityDamaged,
        quantityWrittenOff: inventoryTransferItems.quantityWrittenOff,
        quantityReturned: inventoryTransferItems.quantityReturned,
        toVariantId: inventoryTransferItems.toVariantId,
        toVariantCreated: inventoryTransferItems.toVariantCreated,
        createdAt: inventoryTransferItems.createdAt,
        productId: products.id,
        productName: products.name,
        variantTitle: productVariants.title,
        sku: productVariants.sku,
      })
      .from(inventoryTransferItems)
      .leftJoin(
        productVariants,
        and(
          eq(productVariants.id, inventoryTransferItems.productVariantId),
          eq(productVariants.companyId, companyId),
        ),
      )
      .leftJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.companyId, companyId),
        ),
      )
      .where(eq(inventoryTransferItems.transferId, transferId))
      .execute();

    const activity = await this.getTransferActivity(companyId, transferId);

    // Store to store: both stores' names, and what each line becomes.
    const storeIds = [transfer.fromStoreId, transfer.toStoreId].filter(
      (id): id is string => !!id,
    );
    const storeRows = storeIds.length
      ? await this.db
          .select({ id: stores.id, name: stores.name })
          .from(stores)
          .where(
            and(eq(stores.companyId, companyId), inArray(stores.id, storeIds)),
          )
          .execute()
      : [];
    const storeName = (id: string | null) =>
      storeRows.find((r) => r.id === id)?.name ?? null;
    const destination = await this.storeMatching.describe(
      companyId,
      items.map((i) => i.toVariantId).filter((id): id is string => !!id),
    );

    // Names for the people behind each step, for "Sent by …, received by …".
    const peopleIds = [
      transfer.requestedBy,
      transfer.dispatchedBy,
      transfer.receivedBy,
      transfer.cancelledBy,
    ].filter((id): id is string => !!id);
    const people = peopleIds.length
      ? await this.db
          .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
          })
          .from(users)
          .where(
            and(eq(users.companyId, companyId), inArray(users.id, peopleIds)),
          )
          .execute()
      : [];
    const nameOf = (id: string | null) => {
      const p = id ? people.find((x) => x.id === id) : undefined;
      return p
        ? [p.firstName, p.lastName].filter(Boolean).join(' ') || null
        : null;
    };

    return {
      ...transfer,
      fromStoreName: storeName(transfer.fromStoreId),
      toStoreName: storeName(transfer.toStoreId),
      crossStore:
        !!transfer.fromStoreId &&
        !!transfer.toStoreId &&
        transfer.fromStoreId !== transfer.toStoreId,
      requestedByName: nameOf(transfer.requestedBy),
      dispatchedByName: nameOf(transfer.dispatchedBy),
      receivedByName: nameOf(transfer.receivedBy),
      cancelledByName: nameOf(transfer.cancelledBy),
      items: items.map((it) => ({
        ...it,
        // Store to store: the destination store's variant, as it's shown.
        toVariant: it.toVariantId
          ? (destination.get(it.toVariantId) ?? null)
          : null,
        // Still to arrive or be settled; what a manager can write off or
        // return.
        quantityShortfall:
          it.quantityDispatched -
          it.quantityReceived -
          it.quantityWrittenOff -
          it.quantityReturned,
      })),
      activity,
    };
  }

  /**
   * The transfer's audit trail, newest first: who created it, moved it
   * between statuses or changed its items, and when. Read from the rows
   * this service writes to audit_logs, so it covers what happened through
   * the API, back to the first transfer.
   *
   * Items edits are logged as the full new list, so each one is compared
   * with the list before it to say what actually changed.
   */
  private async getTransferActivity(
    companyId: string,
    transferId: string,
  ): Promise<TransferActivity[]> {
    const logs = await this.db
      .select({
        id: auditLogs.id,
        timestamp: auditLogs.timestamp,
        action: auditLogs.action,
        changes: auditLogs.changes,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(
        and(
          eq(auditLogs.entity, 'inventory_transfer'),
          eq(auditLogs.entityId, transferId),
        ),
      )
      .orderBy(asc(auditLogs.timestamp), asc(auditLogs.id))
      .execute();

    if (!logs.length) return [];

    const changesOf = (raw: unknown) =>
      (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

    const variantIds = new Set<string>();
    for (const log of logs) {
      for (const id of transferLines(changesOf(log.changes).items)?.keys() ??
        []) {
        variantIds.add(id);
      }
    }

    const variantRows = variantIds.size
      ? await this.db
          .select({
            id: productVariants.id,
            title: productVariants.title,
            sku: productVariants.sku,
            productName: products.name,
          })
          .from(productVariants)
          .leftJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.companyId, companyId),
            ),
          )
          .where(
            and(
              eq(productVariants.companyId, companyId),
              inArray(productVariants.id, [...variantIds]),
            ),
          )
          .execute()
      : [];
    const variantById = new Map(variantRows.map((v) => [v.id, v]));

    // The lines as of the entry being read; null until one records them.
    let lines: Map<string, number> | null = null;

    const activity = logs.map((log): TransferActivity => {
      const changes = changesOf(log.changes);
      const by =
        [log.firstName, log.lastName].filter(Boolean).join(' ') || null;
      const note =
        typeof changes.notes === 'string' ? changes.notes.trim() : '';
      const base = {
        id: log.id,
        at: log.timestamp,
        by,
        step: typeof changes.step === 'string' ? changes.step : null,
        fromStatus: null,
        toStatus: null,
        note: note || null,
        itemChanges: [],
      };

      const next = transferLines(changes.items);
      if (next) {
        const itemChanges = diffTransferLines(
          log.action === 'create' ? new Map() : lines,
          next,
        ).map((c) => {
          const v = variantById.get(c.productVariantId);
          return {
            ...c,
            productName: v?.productName ?? null,
            variantTitle: v?.title ?? null,
            sku: v?.sku ?? null,
          };
        });
        lines = next;
        return {
          ...base,
          kind: log.action === 'create' ? 'created' : 'items',
          itemChanges,
        };
      }

      if (typeof changes.afterStatus === 'string') {
        return {
          ...base,
          kind: 'status',
          fromStatus:
            typeof changes.beforeStatus === 'string'
              ? changes.beforeStatus
              : null,
          toStatus: changes.afterStatus,
        };
      }

      return { ...base, kind: log.action === 'create' ? 'created' : 'updated' };
    });

    return activity.reverse();
  }

  // -------------------------------------------------------------------
  // The steps (docs/transfers/plan.md). Each is done by its own side and
  // recorded: who, when, and the quantities. They're the only way a
  // transfer's status changes; the old free status change maps onto them
  // (updateTransferStatus, below).
  // -------------------------------------------------------------------

  /** A step's lock on the transfer and its lines, in a transaction. */
  private async lockForStep(tx: db, companyId: string, transferId: string) {
    const [transfer] = await tx
      .select()
      .from(inventoryTransfers)
      .where(
        and(
          eq(inventoryTransfers.companyId, companyId),
          eq(inventoryTransfers.id, transferId),
        ),
      )
      .for('update')
      .execute();
    if (!transfer) throw new NotFoundException('Transfer not found');

    const lines = await tx
      .select()
      .from(inventoryTransferItems)
      .where(eq(inventoryTransferItems.transferId, transferId))
      .execute();

    return { transfer, lines };
  }

  /** The transfer, outside a transaction, for the checks before a step. */
  private async findTransfer(companyId: string, transferId: string) {
    const transfer = await this.db.query.inventoryTransfers.findFirst({
      where: and(
        eq(inventoryTransfers.companyId, companyId),
        eq(inventoryTransfers.id, transferId),
      ),
    });
    if (!transfer) throw new NotFoundException('Transfer not found');
    return transfer;
  }

  private assertStatus(
    transfer: { status: string },
    allowed: TransferStatus[],
    action: string,
  ) {
    if (!allowed.includes(transfer.status as TransferStatus)) {
      throw new BadRequestException(
        `This transfer is ${STATUS_LABEL[transfer.status] ?? transfer.status}, so it can't be ${action}.`,
      );
    }
  }

  /** Acts at either end: resolving and recalling are a manager's at
   *  either location. */
  private async assertCanActAtEither(
    actor: TransferActor,
    transfer: { fromLocationId: string; toLocationId: string },
  ) {
    try {
      await this.locationAccess.assertCanActAt(
        actor.user,
        actor.userAgent,
        transfer.fromLocationId,
      );
    } catch {
      await this.locationAccess.assertCanActAt(
        actor.user,
        actor.userAgent,
        transfer.toLocationId,
      );
    }
  }

  private async locationNames(
    tx: db,
    companyId: string,
    transfer: { fromLocationId: string; toLocationId: string },
  ) {
    const rows = await tx
      .select({ id: inventoryLocations.id, name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          inArray(inventoryLocations.id, [
            transfer.fromLocationId,
            transfer.toLocationId,
          ]),
        ),
      )
      .execute();
    const byId = new Map(rows.map((r) => [r.id, r.name]));
    return {
      from: byId.get(transfer.fromLocationId) ?? 'the origin',
      to: byId.get(transfer.toLocationId) ?? 'the destination',
    };
  }

  /** Stock out of the origin for each line, as dispatched. */
  private async moveOut(
    tx: db,
    companyId: string,
    transfer: InventoryTransferRow,
    qtyByLine: Map<string, number>,
    toName: string,
  ) {
    for (const [productVariantId, qty] of qtyByLine) {
      if (qty <= 0) continue;
      await this.stockService.adjustInventoryInTx(
        tx,
        companyId,
        productVariantId,
        transfer.fromLocationId,
        -qty,
      );
      await this.ledger.logInTx(tx, {
        companyId,
        locationId: transfer.fromLocationId,
        productVariantId,
        type: 'transfer_out',
        deltaAvailable: -qty,
        ref: { refType: 'transfer', refId: transfer.id },
        note: `Transfer out to ${toName}`,
        meta: { transferId: transfer.id },
      });
    }
  }

  /** Stock into a location: the destination on receipt, or back at the
   *  origin when a shortfall or a recall returns it. */
  private async moveIn(
    tx: db,
    companyId: string,
    transferId: string,
    locationId: string,
    qtyByLine: Map<string, number>,
    note: string,
  ) {
    for (const [productVariantId, qty] of qtyByLine) {
      if (qty <= 0) continue;
      await this.stockService.adjustInventoryInTx(
        tx,
        companyId,
        productVariantId,
        locationId,
        qty,
      );
      await this.ledger.logInTx(tx, {
        companyId,
        locationId,
        productVariantId,
        type: 'transfer_in',
        deltaAvailable: +qty,
        ref: { refType: 'transfer', refId: transferId },
        note,
        meta: { transferId },
      });
    }
  }

  /** Where a transfer stands once a receipt or a settlement lands. */
  private settledStatus(lines: InventoryTransferItemRow[]): TransferStatus {
    const done = lines.every((l) => shortfallOf(l) === 0);
    return done ? 'completed' : 'partially_received';
  }

  private async logStep(
    companyId: string,
    transferId: string,
    actor: TransferActor,
    step: string,
    beforeStatus: string,
    afterStatus: string,
    summary: string,
    note: string | undefined,
    extra: Record<string, unknown> = {},
  ) {
    await this.cache.bumpCompanyVersion(companyId);
    if (!actor.ip) return;
    // The shape getTransferActivity reads ("status" entries with a note),
    // so the admin's and the app's activity trail show each step as it
    // is. Lines go under `lines`, not `items`: `items` means an edit.
    await this.auditService.logAction({
      action: 'update',
      entity: 'inventory_transfer',
      entityId: transferId,
      userId: actor.user.id,
      ipAddress: actor.ip,
      details: `Transfer ${step}`,
      changes: {
        companyId,
        transferId,
        step,
        beforeStatus,
        afterStatus,
        notes: [summary, note?.trim()].filter(Boolean).join(' · '),
        ...extra,
      },
    });
  }

  /**
   * A Sales Lead asks for stock for a shop they work at. No stock moves
   * and none is checked: the origin decides, by accepting (it becomes a
   * draft they can change and dispatch) or declining.
   */
  async requestTransfer(
    companyId: string,
    dto: RequestTransferInput,
    actor: TransferActor,
  ) {
    if (dto.fromLocationId === dto.toLocationId) {
      throw new BadRequestException(
        'fromLocationId and toLocationId must differ',
      );
    }
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      dto.toLocationId,
    );
    const items = await this.withDestinationVariants(
      companyId,
      dto.fromLocationId,
      dto.toLocationId,
      this.normalizeTransferItems(dto.items ?? []),
    );
    if (!items.length) {
      throw new BadRequestException('A request needs at least one item');
    }

    const transfer = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(inventoryTransfers)
        .values({
          companyId,
          fromLocationId: dto.fromLocationId,
          toLocationId: dto.toLocationId,
          notes: dto.notes,
          status: 'requested',
          requestedBy: actor.user.id,
          requestedAt: new Date(),
        })
        .returning()
        .execute();
      await tx
        .insert(inventoryTransferItems)
        .values(
          items.map((it) => ({
            companyId,
            transferId: row.id,
            productVariantId: it.productVariantId,
            quantity: it.quantity,
            toVariantId: it.toVariantId ?? null,
          })),
        )
        .execute();
      return row;
    });

    await this.cache.bumpCompanyVersion(companyId);
    if (actor.ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'inventory_transfer',
        entityId: transfer.id,
        userId: actor.user.id,
        ipAddress: actor.ip,
        details: 'Requested inventory transfer',
        changes: {
          companyId,
          transferId: transfer.id,
          step: 'requested',
          fromLocationId: dto.fromLocationId,
          toLocationId: dto.toLocationId,
          items,
          notes: ['Requested', dto.notes?.trim()].filter(Boolean).join(' · '),
        },
      });
    }
    await this.notifyAfter(companyId, transfer.id, 'requested', actor);
    return this.getTransferById(companyId, transfer.id);
  }

  /** The origin takes a request on: it becomes a draft. */
  async acceptRequest(
    companyId: string,
    transferId: string,
    dto: TransferReasonInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      found.fromLocationId,
    );
    await this.db.transaction(async (tx) => {
      const { transfer } = await this.lockForStep(tx, companyId, transferId);
      this.assertStatus(transfer, ['requested'], 'accepted');
      await tx
        .update(inventoryTransfers)
        .set({ status: 'pending', updatedAt: new Date() })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();
    });
    await this.logStep(
      companyId,
      transferId,
      actor,
      'accepted',
      'requested',
      'pending',
      'Request accepted',
      dto.reason,
    );
    return this.getTransferById(companyId, transferId);
  }

  /** The origin turns a request down, with a reason for the Sales Lead. */
  async declineRequest(
    companyId: string,
    transferId: string,
    dto: TransferReasonInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      found.fromLocationId,
    );
    await this.db.transaction(async (tx) => {
      const { transfer } = await this.lockForStep(tx, companyId, transferId);
      this.assertStatus(transfer, ['requested'], 'declined');
      await tx
        .update(inventoryTransfers)
        .set({
          status: 'cancelled',
          cancelledBy: actor.user.id,
          cancelledAt: new Date(),
          cancelReason: dto.reason?.trim() || null,
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();
    });
    await this.logStep(
      companyId,
      transferId,
      actor,
      'declined',
      'requested',
      'cancelled',
      'Request declined',
      dto.reason,
    );
    await this.notifyAfter(
      companyId,
      transferId,
      'declined',
      actor,
      dto.reason,
    );
    return this.getTransferById(companyId, transferId);
  }

  /**
   * Called off before anything moved: a draft by the origin, or a request
   * by whoever asked for it (or the origin).
   */
  async cancelTransfer(
    companyId: string,
    transferId: string,
    dto: TransferReasonInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    const ownRequest =
      found.status === 'requested' && found.requestedBy === actor.user.id;
    if (!ownRequest) {
      await this.locationAccess.assertCanActAt(
        actor.user,
        actor.userAgent,
        found.fromLocationId,
      );
    }
    const before = await this.db.transaction(async (tx) => {
      const { transfer } = await this.lockForStep(tx, companyId, transferId);
      this.assertStatus(transfer, ['requested', 'pending'], 'cancelled');
      await tx
        .update(inventoryTransfers)
        .set({
          status: 'cancelled',
          cancelledBy: actor.user.id,
          cancelledAt: new Date(),
          cancelReason: dto.reason?.trim() || null,
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();
      return transfer.status;
    });
    await this.logStep(
      companyId,
      transferId,
      actor,
      'cancelled',
      before,
      'cancelled',
      'Cancelled',
      dto.reason,
    );
    return this.getTransferById(companyId, transferId);
  }

  /**
   * The origin sends it: what actually left, per line (never above what
   * was planned). The stock leaves the origin now, checked again here.
   * With receiveNow (an owner or manager at both ends) it's received in
   * full in the same go, both steps recorded under their name.
   */
  async dispatchTransfer(
    companyId: string,
    transferId: string,
    dto: DispatchTransferInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      found.fromLocationId,
    );
    const stores = await this.storeMatching.storesOf(
      companyId,
      found.fromLocationId,
      found.toLocationId,
    );
    if (stores.crossStore) {
      await this.assertWorksInStore(actor, stores.fromStoreId);
      if (dto.receiveNow)
        await this.assertWorksInStore(actor, stores.toStoreId);
    }
    if (dto.receiveNow) {
      const perms = actor.user.permissions ?? [];
      if (
        !perms.includes(ALL_LOCATIONS_PERMISSION) ||
        !perms.includes('inventory.transfers.receive')
      ) {
        throw new ForbiddenException(
          'Only an owner or a manager can send and receive in one go.',
        );
      }
    }

    // What leaves per line: as asked, else as planned.
    const planned = await this.db
      .select()
      .from(inventoryTransferItems)
      .where(eq(inventoryTransferItems.transferId, transferId))
      .execute();
    const qtyByLine = this.dispatchQuantities(planned, dto.items);
    await this.assertEnoughStockForTransfer(
      companyId,
      found.fromLocationId,
      [...qtyByLine].map(([productVariantId, quantity]) => ({
        productVariantId,
        quantity,
      })),
    );

    const units = [...qtyByLine.values()].reduce((a, b) => a + b, 0);
    const plannedUnits = planned.reduce((a, l) => a + l.quantity, 0);

    await this.db.transaction(async (tx) => {
      const { transfer, lines } = await this.lockForStep(
        tx,
        companyId,
        transferId,
      );
      this.assertStatus(transfer, ['pending'], 'dispatched');
      const names = await this.locationNames(tx, companyId, transfer);

      await this.moveOut(tx, companyId, transfer, qtyByLine, names.to);
      // Into another store: what it becomes there, copied as a Draft
      // product where that store doesn't have it.
      await this.ensureDestinationVariants(
        tx,
        companyId,
        transfer,
        lines.filter((l) => (qtyByLine.get(l.productVariantId) ?? 0) > 0),
      );
      for (const line of lines) {
        await tx
          .update(inventoryTransferItems)
          .set({
            quantityDispatched: qtyByLine.get(line.productVariantId) ?? 0,
          })
          .where(eq(inventoryTransferItems.id, line.id))
          .execute();
      }
      await tx
        .update(inventoryTransfers)
        .set({
          status: 'in_transit',
          stockOut: true,
          dispatchedBy: actor.user.id,
          dispatchedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();
    });

    await this.logStep(
      companyId,
      transferId,
      actor,
      'dispatched',
      'pending',
      'in_transit',
      units === plannedUnits
        ? `Dispatched ${plural(units, 'unit')}`
        : `Dispatched ${units} of ${plural(plannedUnits, 'unit')}`,
      dto.notes,
      {
        lines: [...qtyByLine].map(([productVariantId, quantity]) => ({
          productVariantId,
          quantity,
        })),
      },
    );

    if (dto.receiveNow) {
      return this.receiveEverything(companyId, transferId, actor, dto.notes);
    }
    await this.notifyAfter(companyId, transferId, 'dispatched', actor);
    return this.getTransferById(companyId, transferId);
  }

  private dispatchQuantities(
    planned: InventoryTransferItemRow[],
    asked?: { productVariantId: string; quantity: number }[],
  ) {
    const byLine = new Map<string, number>();
    if (!asked) {
      for (const l of planned) byLine.set(l.productVariantId, l.quantity);
    } else {
      const plannedById = new Map(
        planned.map((l) => [l.productVariantId, l.quantity]),
      );
      for (const a of asked) {
        const max = plannedById.get(a.productVariantId);
        if (max === undefined) {
          throw new BadRequestException(
            `An item that isn't on this transfer can't be dispatched (${a.productVariantId}).`,
          );
        }
        const qty = Number(a.quantity);
        if (!Number.isInteger(qty) || qty < 0 || qty > max) {
          throw new BadRequestException(
            `Dispatch between 0 and ${max} of each item, as planned.`,
          );
        }
        byLine.set(a.productVariantId, qty);
      }
      for (const l of planned) {
        if (!byLine.has(l.productVariantId)) byLine.set(l.productVariantId, 0);
      }
    }
    if (![...byLine.values()].some((q) => q > 0)) {
      throw new BadRequestException('Dispatch at least one item.');
    }
    return byLine;
  }

  /**
   * The destination counts what arrived: received (into stock) and
   * damaged (recorded, not stocked) per line, over one or more receipts.
   * A transfer marked in transit before dispatch moved stock still has
   * its stock at the origin: that's taken out first, as planned.
   */
  async receiveTransfer(
    companyId: string,
    transferId: string,
    dto: ReceiveTransferInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      found.toLocationId,
    );
    const stores = await this.storeMatching.storesOf(
      companyId,
      found.fromLocationId,
      found.toLocationId,
    );
    if (stores.crossStore)
      await this.assertWorksInStore(actor, stores.toStoreId);
    return this.receive(companyId, transferId, actor, dto.items, dto.notes);
  }

  /** Receives whatever is still expected on every line. */
  private async receiveEverything(
    companyId: string,
    transferId: string,
    actor: TransferActor,
    notes?: string,
  ) {
    return this.receive(companyId, transferId, actor, 'all', notes);
  }

  private async receive(
    companyId: string,
    transferId: string,
    actor: TransferActor,
    asked: ReceiveTransferInput['items'] | 'all',
    notes?: string,
  ) {
    let summary = '';
    const { before, after } = await this.db.transaction(async (tx) => {
      const { transfer, lines } = await this.lockForStep(
        tx,
        companyId,
        transferId,
      );
      this.assertStatus(
        transfer,
        ['in_transit', 'partially_received'],
        'received',
      );
      const names = await this.locationNames(tx, companyId, transfer);

      // Marked in transit before dispatch moved stock: take it out now.
      if (!transfer.stockOut) {
        const planned = new Map(
          lines.map((l) => [l.productVariantId, l.quantity]),
        );
        await this.moveOut(tx, companyId, transfer, planned, names.to);
        await this.ensureDestinationVariants(tx, companyId, transfer, lines);
        for (const line of lines) line.quantityDispatched = line.quantity;
        await tx
          .update(inventoryTransfers)
          .set({
            stockOut: true,
            dispatchedAt: transfer.dispatchedAt ?? new Date(),
          })
          .where(eq(inventoryTransfers.id, transferId))
          .execute();
      }

      const byId = new Map(lines.map((l) => [l.productVariantId, l]));
      const receipt =
        asked === 'all'
          ? lines.map((l) => ({
              productVariantId: l.productVariantId,
              received: stillExpectedOf(l),
              damaged: 0,
            }))
          : asked;

      const intoStock = new Map<string, number>();
      let received = 0;
      let damaged = 0;
      for (const r of receipt) {
        const line = byId.get(r.productVariantId);
        if (!line) {
          throw new BadRequestException(
            `An item that isn't on this transfer can't be received (${r.productVariantId}).`,
          );
        }
        const rec = Number(r.received ?? 0);
        const dmg = Number(r.damaged ?? 0);
        if (![rec, dmg].every((n) => Number.isInteger(n) && n >= 0)) {
          throw new BadRequestException('Quantities must be whole numbers.');
        }
        const expected = stillExpectedOf(line);
        if (rec + dmg > expected) {
          throw new BadRequestException(
            `Only ${expected} more of an item can be received on this transfer.`,
          );
        }
        line.quantityReceived += rec;
        line.quantityDamaged += dmg;
        received += rec;
        damaged += dmg;
        // Into another store, as that store's own variant.
        if (rec) {
          const into = line.toVariantId ?? line.productVariantId;
          intoStock.set(into, (intoStock.get(into) ?? 0) + rec);
        }
      }
      if (received + damaged === 0) {
        throw new BadRequestException('Receive at least one item.');
      }

      await this.moveIn(
        tx,
        companyId,
        transferId,
        transfer.toLocationId,
        intoStock,
        `Transfer in from ${names.from}`,
      );
      for (const line of lines) {
        await tx
          .update(inventoryTransferItems)
          .set({
            quantityDispatched: line.quantityDispatched,
            quantityReceived: line.quantityReceived,
            quantityDamaged: line.quantityDamaged,
          })
          .where(eq(inventoryTransferItems.id, line.id))
          .execute();
      }

      const status = this.settledStatus(lines);
      await tx
        .update(inventoryTransfers)
        .set({
          status,
          ...(status === 'completed'
            ? { completedAt: new Date(), receivedBy: actor.user.id }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();

      const short = lines.reduce((n, l) => n + shortfallOf(l), 0);
      summary = [
        `Received ${plural(received, 'unit')}`,
        damaged ? `${damaged} damaged` : '',
        short && status !== 'completed'
          ? `${short} still to come or settle`
          : '',
      ]
        .filter(Boolean)
        .join(', ');
      return { before: transfer.status, after: status };
    });

    await this.logStep(
      companyId,
      transferId,
      actor,
      'received',
      before,
      after,
      summary,
      notes,
    );
    await this.notifyAfter(companyId, transferId, 'received', actor);
    return this.getTransferById(companyId, transferId);
  }

  /**
   * A manager settles what didn't arrive (or arrived damaged): written
   * off, or put back at the origin. Nothing is settled automatically.
   */
  async resolveShortfall(
    companyId: string,
    transferId: string,
    dto: ResolveTransferInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.assertCanActAtEither(actor, found);

    let summary = '';
    const { before, after } = await this.db.transaction(async (tx) => {
      const { transfer, lines } = await this.lockForStep(
        tx,
        companyId,
        transferId,
      );
      this.assertStatus(
        transfer,
        ['in_transit', 'partially_received'],
        'settled',
      );
      if (!transfer.stockOut) {
        throw new BadRequestException(
          "This transfer's stock hasn't left the origin yet: receive it, or recall it.",
        );
      }
      const names = await this.locationNames(tx, companyId, transfer);
      const byId = new Map(lines.map((l) => [l.productVariantId, l]));

      const back = new Map<string, number>();
      let writtenOff = 0;
      let returned = 0;
      for (const r of dto.items ?? []) {
        const line = byId.get(r.productVariantId);
        if (!line) {
          throw new BadRequestException(
            `An item that isn't on this transfer can't be settled (${r.productVariantId}).`,
          );
        }
        const off = Number(r.writeOff ?? 0);
        const ret = Number(r.returnToOrigin ?? 0);
        if (![off, ret].every((n) => Number.isInteger(n) && n >= 0)) {
          throw new BadRequestException('Quantities must be whole numbers.');
        }
        const short = shortfallOf(line);
        if (off + ret > short) {
          throw new BadRequestException(
            `Only ${short} of an item is short on this transfer.`,
          );
        }
        line.quantityWrittenOff += off;
        line.quantityReturned += ret;
        writtenOff += off;
        returned += ret;
        if (ret) back.set(line.productVariantId, ret);
      }
      if (writtenOff + returned === 0) {
        throw new BadRequestException('Settle at least one item.');
      }

      await this.moveIn(
        tx,
        companyId,
        transferId,
        transfer.fromLocationId,
        back,
        `Returned from a transfer to ${names.to}`,
      );
      for (const line of lines) {
        await tx
          .update(inventoryTransferItems)
          .set({
            quantityWrittenOff: line.quantityWrittenOff,
            quantityReturned: line.quantityReturned,
          })
          .where(eq(inventoryTransferItems.id, line.id))
          .execute();
      }
      const status = this.settledStatus(lines);
      await tx
        .update(inventoryTransfers)
        .set({
          status,
          ...(status === 'completed' ? { completedAt: new Date() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();

      summary = [
        writtenOff ? `Wrote off ${plural(writtenOff, 'unit')}` : '',
        returned ? `returned ${returned} to ${names.from}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      summary = summary.charAt(0).toUpperCase() + summary.slice(1);
      return { before: transfer.status, after: status };
    });

    await this.logStep(
      companyId,
      transferId,
      actor,
      'resolved',
      before,
      after,
      summary,
      dto.notes,
    );
    return this.getTransferById(companyId, transferId);
  }

  /**
   * A manager calls back a transfer that's in transit and nothing of it
   * has been received or settled yet: what left goes back to the origin.
   */
  async recallTransfer(
    companyId: string,
    transferId: string,
    dto: TransferReasonInput,
    actor: TransferActor,
  ) {
    const found = await this.findTransfer(companyId, transferId);
    await this.assertCanActAtEither(actor, found);

    await this.db.transaction(async (tx) => {
      const { transfer, lines } = await this.lockForStep(
        tx,
        companyId,
        transferId,
      );
      this.assertStatus(transfer, ['in_transit'], 'recalled');
      const names = await this.locationNames(tx, companyId, transfer);
      if (transfer.stockOut) {
        await this.moveIn(
          tx,
          companyId,
          transferId,
          transfer.fromLocationId,
          new Map(lines.map((l) => [l.productVariantId, l.quantityDispatched])),
          `Recalled from a transfer to ${names.to}`,
        );
        for (const line of lines) {
          await tx
            .update(inventoryTransferItems)
            .set({ quantityReturned: line.quantityDispatched })
            .where(eq(inventoryTransferItems.id, line.id))
            .execute();
        }
      }
      await tx
        .update(inventoryTransfers)
        .set({
          status: 'cancelled',
          cancelledBy: actor.user.id,
          cancelledAt: new Date(),
          cancelReason: dto.reason?.trim() || null,
          updatedAt: new Date(),
        })
        .where(eq(inventoryTransfers.id, transferId))
        .execute();
    });

    await this.logStep(
      companyId,
      transferId,
      actor,
      'recalled',
      'in_transit',
      'cancelled',
      'Recalled: stock back at the origin',
      dto.reason,
    );
    return this.getTransferById(companyId, transferId);
  }

  /**
   * The old free status change, kept for the shipped Expo app and until the
   * admin moves to the steps. It maps onto them, so it can no longer move
   * stock twice or take a finished transfer back:
   *  - in_transit: dispatch everything as planned;
   *  - completed: receive whatever is still expected (dispatching first if
   *    it's still a draft);
   *  - cancelled: cancel a request or draft, or recall a transfer in
   *    transit that nothing of has been received;
   *  - pending: accept a request.
   * In the admin (a browser) each needs that step's permission. The apps,
   * 2.0.0 included, keep the old permission alone: they don't know the
   * step permissions, and the app's own steps come with its new transfer
   * screens.
   */
  async updateTransferStatus(
    companyId: string,
    transferId: string,
    dto: UpdateTransferStatusInput,
    user?: User,
    ip?: string,
    userAgent?: string,
  ) {
    if (!user) throw new ForbiddenException();
    const actor: TransferActor = { user, ip, userAgent };
    const inBrowser = isBrowser(userAgent);
    const need = (perm: string) => {
      if (inBrowser && !(user.permissions ?? []).includes(perm)) {
        throw new ForbiddenException(
          "You don't have permission to perform this action.",
        );
      }
    };

    const current = await this.findTransfer(companyId, transferId);
    if (current.status === dto.status) return current;

    switch (dto.status) {
      case 'in_transit':
        need('inventory.transfers.dispatch');
        await this.dispatchTransfer(
          companyId,
          transferId,
          { notes: dto.notes },
          actor,
        );
        break;
      case 'completed':
        need('inventory.transfers.receive');
        if (current.status === 'pending') {
          need('inventory.transfers.dispatch');
          await this.dispatchTransfer(
            companyId,
            transferId,
            { notes: dto.notes },
            actor,
          );
        }
        await this.locationAccess.assertCanActAt(
          user,
          userAgent,
          current.toLocationId,
        );
        await this.receiveEverything(companyId, transferId, actor, dto.notes);
        break;
      case 'cancelled':
        if (current.status === 'in_transit') {
          need('inventory.transfers.resolve');
          await this.recallTransfer(
            companyId,
            transferId,
            { reason: dto.notes },
            actor,
          );
        } else {
          await this.cancelTransfer(
            companyId,
            transferId,
            { reason: dto.notes },
            actor,
          );
        }
        break;
      case 'pending':
        need('inventory.transfers.dispatch');
        await this.acceptRequest(
          companyId,
          transferId,
          { reason: dto.notes },
          actor,
        );
        break;
      default:
        throw new BadRequestException('Unknown status');
    }

    return this.findTransfer(companyId, transferId);
  }

  async updateTransferItems(
    companyId: string,
    transferId: string,
    dto: UpdateTransferItemsInput,
    user?: User,
    ip?: string,
    userAgent?: string,
  ) {
    const existing = await this.db.query.inventoryTransfers.findFirst({
      where: and(
        eq(inventoryTransfers.companyId, companyId),
        eq(inventoryTransfers.id, transferId),
      ),
    });

    if (!existing) throw new NotFoundException('Transfer not found');

    this.assertStatus(existing, ['requested', 'pending'], 'edited');
    // A request by whoever asked for it; otherwise at the origin. Owners
    // and managers pass the location check everywhere.
    const ownRequest =
      existing.status === 'requested' && existing.requestedBy === user?.id;
    if (user && !ownRequest) {
      await this.locationAccess.assertCanActAt(
        user,
        userAgent,
        existing.fromLocationId,
      );
    }
    const isRequest = existing.status === 'requested';

    const variantIds = (dto.items ?? []).map((i) => i.productVariantId);

    const variantRows = await this.db
      .select({
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        productName: products.name,
      })
      .from(productVariants)
      .leftJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, variantIds),
        ),
      )
      .execute();

    const variantById = new Map(variantRows.map((v) => [v.id, v]));

    try {
      // A request asks; the origin's stock is checked when it's sent.
      if (isRequest) {
        if (!this.normalizeTransferItems(dto.items ?? []).length) {
          throw new BadRequestException('A request needs at least one item');
        }
      } else {
        await this.assertEnoughStockForTransfer(
          companyId,
          existing.fromLocationId,
          dto.items ?? [],
        );
      }
    } catch (err) {
      if (
        err instanceof BadRequestException &&
        (err.getResponse() as any)?.errors
      ) {
        const response = err.getResponse() as any;
        throw new BadRequestException({
          message: response.message,
          errors: response.errors.map((e: any) => {
            const v = variantById.get(e.productVariantId);
            return {
              ...e,
              productName: v?.productName ?? null,
              variantTitle: v?.title ?? null,
              sku: v?.sku ?? null,
              label: [v?.productName, v?.title].filter(Boolean).join(' — '),
            };
          }),
        });
      }
      throw err;
    }

    // Into another store: lines keep the match they had unless a new one
    // is picked; new lines are matched.
    const before = await this.db
      .select({
        productVariantId: inventoryTransferItems.productVariantId,
        toVariantId: inventoryTransferItems.toVariantId,
      })
      .from(inventoryTransferItems)
      .where(eq(inventoryTransferItems.transferId, transferId))
      .execute();
    const normalized = await this.withDestinationVariants(
      companyId,
      existing.fromLocationId,
      existing.toLocationId,
      this.normalizeTransferItems(dto.items ?? []),
      new Map(before.map((b) => [b.productVariantId, b.toVariantId])),
    );

    const result = await this.db.transaction(async (tx) => {
      await tx
        .delete(inventoryTransferItems)
        .where(and(eq(inventoryTransferItems.transferId, transferId)))
        .execute();

      await tx
        .insert(inventoryTransferItems)
        .values(
          normalized.map((item) => ({
            companyId,
            transferId,
            productVariantId: item.productVariantId,
            quantity: item.quantity,
            toVariantId: item.toVariantId ?? null,
          })),
        )
        .execute();

      return tx.query.inventoryTransferItems.findMany({
        where: eq(inventoryTransferItems.transferId, transferId),
      });
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'inventory_transfer',
        entityId: transferId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated transfer items',
        changes: {
          companyId,
          transferId,
          items: dto.items,
        },
      });
    }

    return result;
  }

  async getStoreTransferHistory(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['inventory', 'stores', storeId, 'transfers', 'history', 'v2'],
      async () => {
        // 1) Store location ids (no store_locations table anymore)
        const locs = await this.db
          .select({ id: inventoryLocations.id })
          .from(inventoryLocations)
          .where(
            and(
              eq(inventoryLocations.companyId, companyId),
              eq(inventoryLocations.storeId, storeId),
              eq(inventoryLocations.isActive, true),
            ),
          )
          .execute();

        const storeLocationIds = locs.map((l) => l.id);
        if (storeLocationIds.length === 0) return [];

        // 2) Transfers touching this store (from OR to)
        const transfers = await this.db
          .select({
            id: inventoryTransfers.id,
            fromLocationId: inventoryTransfers.fromLocationId,
            toLocationId: inventoryTransfers.toLocationId,
          })
          .from(inventoryTransfers)
          .where(
            and(
              eq(inventoryTransfers.companyId, companyId),
              or(
                inArray(inventoryTransfers.fromLocationId, storeLocationIds),
                inArray(inventoryTransfers.toLocationId, storeLocationIds),
              ),
            ),
          )
          .execute();

        if (transfers.length === 0) return [];

        const transferIds = transfers.map((t) => t.id);
        const transferById = new Map(transfers.map((t) => [t.id, t]));

        // 3) Location names for those transfers
        const allLocationIds = Array.from(
          new Set(transfers.flatMap((t) => [t.fromLocationId, t.toLocationId])),
        );

        const locRows = await this.db
          .select({
            id: inventoryLocations.id,
            name: inventoryLocations.name,
          })
          .from(inventoryLocations)
          .where(
            and(
              eq(inventoryLocations.companyId, companyId),
              inArray(inventoryLocations.id, allLocationIds),
            ),
          )
          .execute();

        const locNameById = new Map(locRows.map((l) => [l.id, l.name]));

        // 4) Audit logs + user names (join)
        // ✅ add companyId filter
        const logs = await this.db
          .select({
            id: auditLogs.id,
            timestamp: auditLogs.timestamp,
            transferId: auditLogs.entityId,
            changes: auditLogs.changes,
            firstName: users.firstName,
            lastName: users.lastName,
          })
          .from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.userId))
          .where(
            and(
              eq(auditLogs.entity, 'inventory_transfer'),
              inArray(auditLogs.entityId, transferIds),
            ),
          )
          .orderBy(desc(auditLogs.timestamp))
          .execute();

        // 5) Return simplified shape
        return logs.map((l) => {
          const t = l.transferId ? transferById.get(l.transferId) : undefined;

          return {
            id: l.id,
            timestamp: l.timestamp,
            by: {
              firstName: l.firstName ?? null,
              lastName: l.lastName ?? null,
            },
            transferId: l.transferId ?? null,
            fromLocationName: t
              ? (locNameById.get(t.fromLocationId) ?? null)
              : null,
            toLocationName: t
              ? (locNameById.get(t.toLocationId) ?? null)
              : null,
            changes: l.changes ?? null,
          };
        });
      },
    );
  }
}
