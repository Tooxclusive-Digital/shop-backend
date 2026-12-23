import { BadRequestException } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryLocations,
  invoiceSeries,
  storefrontBases,
  storefrontOverrides,
  storefrontThemes,
} from 'src/infrastructure/drizzle/schema';
import { receiptStoreCode } from 'src/domains/finance/payment/services/receipt-numbering';

/**
 * What every new store needs to be usable, however it's created (setup's
 * first store, or Settings → Stores): a default warehouse to hold stock,
 * and a draft storefront override on the default base and theme, which
 * the website builder edits. Setup made both; Settings → Stores made
 * neither, so a second store had nowhere to put inventory and no site.
 */

export async function insertDefaultWarehouse(
  tx: db,
  ids: { companyId: string; storeId: string },
) {
  // name is a fixed "Warehouse" — the store name is already implied by
  // scope (companyId/storeId), so repeating it in the label is noise.
  // code is a fixed literal — safe today since uniqueness is scoped per
  // store, but would need to change if a store is ever allowed multiple
  // auto-created locations.
  const [warehouse] = await tx
    .insert(inventoryLocations)
    .values({
      companyId: ids.companyId,
      storeId: ids.storeId,
      name: 'Warehouse',
      code: 'WAREHOUSE-001',
      type: 'warehouse',
      isDefault: true,
      isActive: true,
      fulfillsOnlineOrders: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    .returning()
    .execute();

  return warehouse;
}

async function getDefaultBaseId(tx: db) {
  const [base] = await tx
    .select({ id: storefrontBases.id })
    .from(storefrontBases)
    .where(
      and(
        eq(storefrontBases.key, 'default-v1'),
        eq(storefrontBases.isActive, true),
      ),
    )
    .limit(1)
    .execute();

  if (!base?.id) {
    throw new BadRequestException('No default storefront base found');
  }

  return base.id;
}

/**
 * The themes a new store starts on, first choice first. Modave is no
 * longer offered to merchants; it stays here so a database without Adire
 * can still set up a store.
 */
const DEFAULT_THEME_KEYS = ['adire', 'modave'];

async function getDefaultThemeId(tx: db) {
  const themes = await tx
    .select({ id: storefrontThemes.id, key: storefrontThemes.key })
    .from(storefrontThemes)
    .where(
      and(
        inArray(storefrontThemes.key, DEFAULT_THEME_KEYS),
        isNull(storefrontThemes.companyId),
        eq(storefrontThemes.isActive, true),
      ),
    )
    .execute();

  for (const key of DEFAULT_THEME_KEYS) {
    const theme = themes.find((t) => t.key === key);
    if (theme) return theme.id;
  }
  throw new BadRequestException('No default storefront theme found');
}

/**
 * The booking theme a store that takes bookings starts on: Calla, once
 * it's released (shown in the theme gallery). Null until then, so a
 * hidden theme being tried out never lands on a merchant's new store.
 */
async function getBookingThemeId(tx: db) {
  const [theme] = await tx
    .select({ id: storefrontThemes.id })
    .from(storefrontThemes)
    .where(
      and(
        eq(storefrontThemes.key, 'calla'),
        isNull(storefrontThemes.companyId),
        eq(storefrontThemes.isActive, true),
        eq(storefrontThemes.showInGallery, true),
      ),
    )
    .limit(1)
    .execute();

  return theme?.id ?? null;
}

export async function insertDraftStorefrontOverride(
  tx: db,
  ids: { companyId: string; storeId: string },
  opts: { takesBookings?: boolean } = {},
) {
  const baseId = await getDefaultBaseId(tx);
  const themeId =
    (opts.takesBookings ? await getBookingThemeId(tx) : null) ??
    (await getDefaultThemeId(tx));

  const [draftOverride] = await tx
    .insert(storefrontOverrides)
    .values({
      companyId: ids.companyId,
      storeId: ids.storeId,
      status: 'draft' as any,
      baseId,
      themeId,
      publishedAt: null,
    } as any)
    .returning()
    .execute();

  return draftOverride;
}

/**
 * The invoice prefix for a company's second and later stores, e.g.
 * "INV-LAG-".
 *
 * Invoice numbers are unique across the whole company
 * (invoices_company_number_uq), but every store numbers its invoices from
 * 1. Two stores both on "INV-" each reach INV-000001, and whichever issues
 * it second fails. The store code keeps them apart, the same code receipts
 * use (RCT-LAG-000001). Stores whose names share their first three letters
 * get a digit: INV-LAG-, INV-LAG2-. The first store, made by setup, keeps
 * plain "INV-".
 */
export async function storeInvoicePrefix(
  tx: db,
  companyId: string,
  storeName: string,
) {
  const rows = await tx
    .select({ prefix: invoiceSeries.prefix })
    .from(invoiceSeries)
    .where(eq(invoiceSeries.companyId, companyId))
    .execute();
  const taken = new Set(rows.map((r) => r.prefix.toUpperCase()));

  const code = receiptStoreCode(storeName);
  for (let n = 1; ; n++) {
    const prefix = `INV-${code}${n === 1 ? '' : n}-`;
    if (!taken.has(prefix)) return prefix;
  }
}
