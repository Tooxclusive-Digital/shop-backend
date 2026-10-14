import type {
  DealActivityType,
  DealLostReason,
  DealOnHoldReason,
  DealSource,
  PipelineStageTrigger,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';

export interface CreateStageInput {
  storeId: string;
  name: string;
  type: PipelineStageType;
  followUpDays?: number | null;
  followUpOnNeededBy?: boolean;
  winProbability?: number;
}

export interface UpdateStageInput {
  name?: string;
  type?: PipelineStageType;
  trigger?: PipelineStageTrigger | null;
  followUpDays?: number | null;
  followUpOnNeededBy?: boolean;
  winProbability?: number;
}

export type BoardSort = 'next_follow_up' | 'value' | 'newest' | 'needed_by';
export type FollowUpFilter = 'overdue' | 'today' | 'upcoming';

export interface BoardQueryInput {
  storeId: string;
  /** 'mine' is the default for anyone without deals.read_all. */
  whose?: 'mine' | 'everyone';
  source?: DealSource;
  followUp?: FollowUpFilter;
  q?: string;
  sort?: BoardSort;
  /** Won and lost columns instead of the live ones. */
  closed?: boolean;
  perStage?: number;
}

export interface StageColumnQueryInput extends BoardQueryInput {
  stageId: string;
  offset?: number;
  limit?: number;
}

export interface NewCustomerInput {
  name: string;
  phone?: string | null;
  email?: string | null;
}

/** A catalogue variant, or a written-in line with a name. */
export interface DealProductInput {
  variantId?: string | null;
  name?: string | null;
  quantity: number;
  /** Minor units. Catalogue lines copy today's price when this is left out. */
  unitPriceMinor?: number | null;
}

export interface CreateDealInput {
  storeId: string;
  /** An existing customer, or the details to find or create one. */
  customerId?: string | null;
  customer?: NewCustomerInput | null;
  /** Falls back to the products' names when left out. */
  title?: string | null;
  productInterest?: string | null;
  /** Left out, the value follows the products' total. */
  valueMinor?: number | null;
  products?: DealProductInput[];
  source?: DealSource;
  stageId?: string | null;
  ownerUserId?: string | null;
  /** YYYY-MM-DD. Falls back to the stage's default. */
  nextFollowUpOn?: string | null;
  neededBy?: string | null;
}

export interface UpdateDealInput {
  version: number;
  title?: string;
  productInterest?: string | null;
  /** A value typed by hand stops following the products. */
  valueMinor?: number;
  /** True puts the value back on the products' total. */
  valueFollowsProducts?: boolean;
  source?: DealSource;
  ownerUserId?: string | null;
  neededBy?: string | null;
}

export interface MoveDealInput {
  stageId: string;
  /** The version the mover saw. Stale moves are refused. */
  version?: number;
  nextFollowUpOn?: string | null;
  onHoldReason?: DealOnHoldReason | null;
  lostReason?: DealLostReason | null;
  lostNote?: string | null;
}

export interface CreateActivityInput {
  type: Extract<
    DealActivityType,
    'note' | 'call' | 'whatsapp' | 'instagram' | 'email' | 'visit' | 'follow_up'
  >;
  body?: string | null;
  occurredAt?: string | null;
  /** Follow-ups only: the day it's due. */
  dueOn?: string | null;
  attachments?: { key: string; name: string; contentType: string }[];
}

export interface CompleteFollowUpInput {
  /** Required when this was the deal's last open follow-up. */
  next?: { dueOn: string; body?: string | null } | null;
}

export interface SnoozeFollowUpInput {
  dueOn: string;
}
