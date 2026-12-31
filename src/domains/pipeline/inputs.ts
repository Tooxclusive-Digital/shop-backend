import type {
  DealActivityType,
  DealLostReason,
  DealOnHoldReason,
  DealSource,
  PipelineStageTrigger,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';

export interface CreatePipelineInput {
  storeId: string;
  name: string;
  /** One of the two: a template's stages, or a copy of another pipeline's. */
  templateKey?: string | null;
  copyFromPipelineId?: string | null;
}

export interface ApplyTemplateInput {
  templateKey: string;
  /**
   * Where the deals of each stage the template doesn't keep go, by the
   * name of a stage in the template. Needed for every such stage that
   * holds live deals.
   */
  moves?: { fromStageId: string; toStageName: string }[];
}

export interface CreateStageInput {
  pipelineId: string;
  name: string;
  type: PipelineStageType;
  /** Where it goes: right after or right before a stage of the pipeline. */
  afterStageId?: string | null;
  beforeStageId?: string | null;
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
/** 'due' is overdue and today together: what needs attention. */
export type FollowUpFilter = 'due' | 'overdue' | 'today' | 'upcoming';

export interface BoardQueryInput {
  storeId: string;
  /** The store's first pipeline when left out. */
  pipelineId?: string;
  /** 'mine' is the default for anyone without deals.read_all. */
  whose?: 'mine' | 'everyone';
  source?: DealSource;
  followUp?: FollowUpFilter;
  q?: string;
  /** YYYY-MM: only deals opened that month (Lagos). Left out, every deal. */
  month?: string;
  sort?: BoardSort;
  /** Won and lost columns instead of the live ones. */
  closed?: boolean;
  perStage?: number;
}

export interface StageColumnQueryInput extends BoardQueryInput {
  /** Required unless it's the archived column. */
  stageId?: string;
  archived?: boolean;
  offset?: number;
  limit?: number;
}

export type DealListSort =
  | BoardSort
  | 'customer'
  | 'stage'
  | 'owner'
  | 'source'
  | 'in_stage';

/** Every deal in one table, across stages, a page at a time. */
export interface DealListQueryInput extends Omit<
  BoardQueryInput,
  'sort' | 'perStage'
> {
  /** One stage, of any type. Left out, the live stages (or the closed), or
   *  every stage when it's asked for by follow-up. */
  stageId?: string;
  /** Archived deals instead, whatever their stage. */
  archived?: boolean;
  sort?: DealListSort;
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

export type BulkDealAction = 'move' | 'owner' | 'snooze' | 'archive';

export interface BulkDealsInput {
  action: BulkDealAction;
  /** Each with the version the person saw; changed ones are skipped. */
  deals: { id: string; version: number }[];
  /** move */
  stageId?: string;
  nextFollowUpOn?: string | null;
  onHoldReason?: DealOnHoldReason | null;
  lostReason?: DealLostReason | null;
  lostNote?: string | null;
  /** owner */
  ownerUserId?: string | null;
  /** snooze */
  dueOn?: string;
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
  /** Left out, the stage's pipeline, or the store's first. */
  pipelineId?: string | null;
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
  /**
   * YYYY-MM-DD: the day it came in, for a deal added after the fact. It
   * dates the deal, so it shows in that month. Left out, now.
   */
  openedOn?: string | null;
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
  /**
   * Follow-ups only: who it's for, when not the owner. Someone not on the
   * deal is added to it, which only the owner or a manager can do.
   */
  assignedToUserId?: string | null;
  attachments?: { key: string; name: string; contentType: string }[];
}

export interface CompleteFollowUpInput {
  /** Required when this was the deal's last open follow-up. */
  next?: { dueOn: string; body?: string | null } | null;
  /** What happened, logged on the deal as the follow-up is ticked off. */
  outcome?: { type: LoggedType; body: string } | null;
}

/** A deal timeline's tabs; left out, everything. */
export type TimelineTab =
  | 'notes'
  | 'activities'
  | 'follow_ups'
  | 'stages'
  | 'files';

export interface ActivitiesQueryInput {
  before?: string;
  limit?: number;
  tab?: TimelineTab;
}

export interface SnoozeFollowUpInput {
  dueOn: string;
}

export interface SnoozeDealInput {
  dueOn: string;
  version?: number;
}

export type FollowUpTab = 'due' | 'upcoming' | 'done';

/** The kinds of thing people log on a deal, for the team's activity. */
export const LOGGED_TYPES = [
  'note',
  'call',
  'whatsapp',
  'instagram',
  'email',
  'visit',
] as const;
export type LoggedType = (typeof LOGGED_TYPES)[number];

/** How far back the activity page looks; left out, all of it. */
export type ActivityPeriod = 'today' | 'this_week' | 'last_week' | 'this_month';

export interface TeamActivityQueryInput {
  storeId: string;
  /** One person's, or everyone's when left out. */
  personId?: string;
  /** One kind; follow_up is follow-ups set and ticked off. */
  type?: LoggedType | 'follow_up';
  period?: ActivityPeriod;
  offset?: number;
  limit?: number;
}

export interface FollowUpListQueryInput {
  /** Due is overdue and today; done is ticked off since Monday. */
  tab?: FollowUpTab;
  /** Left out, every store the person works in. */
  storeId?: string;
  whose?: 'mine' | 'everyone';
  q?: string;
  offset?: number;
  limit?: number;
}
