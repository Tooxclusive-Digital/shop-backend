import type { User } from 'src/domains/iam/types/user.type';

/**
 * Changes the AI Assistant can propose (workspace/docs/assistant-actions/
 * plan.md, phase 2). The tool only prepares one: it's saved as pending and
 * shown to the merchant as a card, and nothing changes until they press
 * Confirm. Each needs the permissions of the admin page that makes the same
 * change, all of them, as that page's endpoint does.
 */
export const ACTION_TOOL_PERMISSIONS: Record<string, readonly string[]> = {
  propose_price_change: ['products.update'],
  propose_stock_adjustment: ['inventory.items.update', 'inventory.adjust'],
  propose_product_copy: ['products.update'],
  propose_product_status: ['products.update'],
  propose_product_categories: ['products.update'],
  propose_main_photo: ['products.update'],
  propose_add_variant: ['products.update'],
  propose_create_product: ['products.create'],
  propose_record_payment: ['orders.update'],
  propose_fulfil_orders: ['orders.update'],
  propose_cancel_orders: ['orders.update'],
  propose_create_customer: ['customers.create'],
  propose_update_customer: ['customers.update'],
  propose_create_order: ['orders.manual.create'],
  propose_create_quote: ['quotes.create'],
  propose_convert_quote: ['quotes.update'],
  // The order page's item edits need both: changing a line is
  // orders.update, adding one is orders.manual.edit.
  propose_edit_order: ['orders.update', 'orders.manual.edit'],
  propose_order_delivery: ['orders.update'],
  propose_edit_quote: ['quotes.update'],
  propose_send_quote: ['quotes.update'],
};

/** Setting opening stock on a new product or variant also needs the
 * Inventory page's adjust permissions. */
export const STOCK_PERMISSIONS: readonly string[] =
  ACTION_TOOL_PERMISSIONS.propose_stock_adjustment;

export const ACTION_TOOL_NAMES: readonly string[] = Object.keys(
  ACTION_TOOL_PERMISSIONS,
);

export const ACTION_KIND_BY_TOOL: Record<string, string> = {
  propose_price_change: 'price_change',
  propose_stock_adjustment: 'stock_adjustment',
  propose_product_copy: 'product_copy',
  propose_product_status: 'product_status',
  propose_product_categories: 'product_categories',
  propose_main_photo: 'main_photo',
  propose_add_variant: 'add_variant',
  propose_create_product: 'create_product',
  propose_record_payment: 'record_payment',
  propose_fulfil_orders: 'fulfil_orders',
  propose_cancel_orders: 'cancel_orders',
  propose_create_customer: 'create_customer',
  propose_update_customer: 'update_customer',
  propose_create_order: 'create_order',
  propose_create_quote: 'create_quote',
  propose_convert_quote: 'convert_quote',
  propose_edit_order: 'edit_order',
  propose_order_delivery: 'order_delivery',
  propose_edit_quote: 'edit_quote',
  propose_send_quote: 'send_quote',
};

/** A pending card can be confirmed for this long. */
export const ACTION_TTL_MS = 10 * 60_000;
/** A confirmed change can be undone for this long. */
export const UNDO_WINDOW_MS = 5 * 60_000;
/** Rows one change may touch. */
export const MAX_ACTION_ROWS = 50;
/** Cards one turn may propose. */
export const MAX_ACTIONS_PER_TURN = 3;

/** Who a proposal is for, from the signed turn context. */
export type ActionScope = {
  companyId: string;
  storeId: string;
  userId: string;
  permissions: string[];
  turnId: string;
};

/** The person pressing Confirm or Undo, from their own request. */
export type ActionActor = {
  user: User;
  ip: string;
  userAgent?: string;
};

export type PreviewRow = {
  label: string;
  before: string;
  after: string;
  /** Where the row's record lives in the admin. */
  href?: string;
};

export type ActionPreview = {
  /** One line under the title: what and how many. */
  summary: string;
  rows: PreviewRow[];
  warnings: string[];
};

export type Prepared =
  | {
      title: string;
      params: Record<string, unknown>;
      preview: ActionPreview;
    }
  | { error: string };

export type ActionStatus =
  | 'pending'
  | 'running'
  | 'confirmed'
  | 'cancelled'
  | 'expired'
  | 'failed'
  | 'undoing'
  | 'undone';

/** A card as the admin shows it. */
export type ActionCard = {
  id: string;
  kind: string;
  title: string;
  status: ActionStatus;
  preview: ActionPreview;
  error: string | null;
  expiresAt: string;
  undoUntil: string | null;
};

/**
 * One kind of change. prepare() reads and checks, and writes nothing.
 * apply() and undo() run through the service the admin page uses, and
 * refuse (ActionRefused) when the records moved since the card was made.
 */
export interface ActionKind {
  readonly kind: string;
  /** The audit entity the change is filed under. */
  readonly entity: string;
  readonly permissions: readonly string[];
  readonly undoable: boolean;
  prepare(args: Record<string, unknown>, scope: ActionScope): Promise<Prepared>;
  apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ): Promise<Record<string, unknown>>;
  undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ): Promise<Record<string, unknown>>;
}

/**
 * The user agent the Assistant's location checks run as. Change cards are
 * web admin only, so the admin's location rule always applies: without a
 * browser agent, LocationAccessService.assertCanActAt waves the request
 * through as an old app that can't show the refusal (isLegacyApp).
 */
export const ADMIN_WEB_AGENT = 'Mozilla/5.0 (SalesCenta AI Assistant)';

/** A refusal the merchant should read as is, on the card. */
export class ActionRefused extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The model's id list, keeping only well-formed, distinct UUIDs. */
export function uuidList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.map((v) => String(v ?? '').trim()).filter((v) => UUID.test(v)),
    ),
  ];
}

export const isUuid = (value: unknown) =>
  typeof value === 'string' && UUID.test(value.trim());

/** A number the model sent, or undefined. */
export function numberArg(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Money as the admin shows it, in the variant's currency. */
export function money(value: number | string, currency = 'NGN'): string {
  const n = Number(value);
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** Two decimal places, as numeric(10,2) stores it. */
export const toPriceString = (n: number) =>
  (Math.round(n * 100) / 100).toFixed(2);
