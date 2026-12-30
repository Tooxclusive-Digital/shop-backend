import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  dealLostReasonEnum,
  dealOnHoldReasonEnum,
  dealSourceEnum,
  pipelineStageTriggerEnum,
  pipelineStageTypeEnum,
} from 'src/infrastructure/drizzle/schema/enum.schema';
import type {
  DealLostReason,
  DealOnHoldReason,
  DealSource,
  PipelineStageTrigger,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'must be a date like 2026-10-14';

// ---------------- Pipeline ----------------

export class SetupPipelineDto {
  // Bare @IsUUID, matching every other storeId in the codebase.
  @IsUUID()
  storeId!: string;

  @IsString()
  @Length(1, 40)
  templateKey!: string;
}

export class WebsiteLeadsDto {
  @IsUUID()
  storeId!: string;

  /** Null turns website leads off. */
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  pipelineId!: string | null;

  /** Null: nobody, for a manager to hand out. */
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  ownerUserId!: string | null;
}

export class PipelineQueryDto {
  @IsUUID()
  storeId!: string;

  /** Left out, the store's first pipeline. */
  @IsOptional()
  @IsUUID()
  pipelineId?: string;
}

export class CreatePipelineDto {
  @IsUUID()
  storeId!: string;

  @IsString()
  @Length(1, 60)
  name!: string;

  /** One of the two: a template, or a copy of another pipeline's stages. */
  @IsOptional()
  @IsString()
  @Length(1, 40)
  templateKey?: string;

  @IsOptional()
  @IsUUID()
  copyFromPipelineId?: string;
}

export class RenamePipelineDto {
  @IsString()
  @Length(1, 60)
  name!: string;
}

export class ReorderPipelinesDto {
  @IsUUID()
  storeId!: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  pipelineIds!: string[];
}

export class StageMoveDto {
  @IsUUID()
  fromStageId!: string;

  @IsString()
  @Length(1, 60)
  toStageName!: string;
}

export class ApplyTemplateDto {
  @IsString()
  @Length(1, 40)
  templateKey!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StageMoveDto)
  moves?: StageMoveDto[];
}

export class CreateStageDto {
  @IsUUID()
  pipelineId!: string;

  @IsString()
  @Length(1, 60)
  name!: string;

  @IsIn(pipelineStageTypeEnum.enumValues)
  type!: PipelineStageType;

  /** Where it goes: right after, or right before, one of the stages. */
  @IsOptional()
  @IsUUID()
  afterStageId?: string;

  @IsOptional()
  @IsUUID()
  beforeStageId?: string;

  @ValidateIf((o) => o.followUpDays !== null && o.followUpDays !== undefined)
  @IsInt()
  @Min(0)
  @Max(365)
  followUpDays?: number | null;

  @IsOptional()
  @IsBoolean()
  followUpOnNeededBy?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  winProbability?: number;
}

export class UpdateStageDto {
  @IsOptional()
  @IsString()
  @Length(1, 60)
  name?: string;

  @IsOptional()
  @IsIn(pipelineStageTypeEnum.enumValues)
  type?: PipelineStageType;

  // Null clears it, so @ValidateIf rather than @IsOptional.
  @ValidateIf((o) => o.trigger !== null && o.trigger !== undefined)
  @IsIn(pipelineStageTriggerEnum.enumValues)
  trigger?: PipelineStageTrigger | null;

  @ValidateIf((o) => o.followUpDays !== null && o.followUpDays !== undefined)
  @IsInt()
  @Min(0)
  @Max(365)
  followUpDays?: number | null;

  @IsOptional()
  @IsBoolean()
  followUpOnNeededBy?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  winProbability?: number;
}

export class ReorderStagesDto {
  @IsUUID()
  pipelineId!: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  stageIds!: string[];
}

// ---------------- Board ----------------

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' || value === '1';

export class ArchiveStageQueryDto {
  /** Where the stage's deals go, when it has any. */
  @IsOptional()
  @IsUUID()
  moveDealsTo?: string;
}

/** What narrows the board and the list alike. */
class DealFiltersDto {
  @IsUUID()
  storeId!: string;

  /** Left out, the store's first pipeline. */
  @IsOptional()
  @IsUUID()
  pipelineId?: string;

  @IsOptional()
  @IsIn(['mine', 'everyone'])
  whose?: 'mine' | 'everyone';

  @IsOptional()
  @IsIn(dealSourceEnum.enumValues)
  source?: DealSource;

  @IsOptional()
  @IsIn(['due', 'overdue', 'today', 'upcoming'])
  followUp?: 'due' | 'overdue' | 'today' | 'upcoming';

  @IsOptional()
  @IsString()
  @Length(0, 100)
  q?: string;

  /** Deals opened in this month (Lagos), as 2026-10. */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be like 2026-10' })
  month?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  closed?: boolean;
}

export class BoardQueryDto extends DealFiltersDto {
  @IsOptional()
  @IsIn(['next_follow_up', 'value', 'newest', 'needed_by'])
  sort?: 'next_follow_up' | 'value' | 'newest' | 'needed_by';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  perStage?: number;
}

const LIST_SORTS = [
  'next_follow_up',
  'value',
  'newest',
  'needed_by',
  'customer',
  'stage',
  'owner',
  'source',
  'in_stage',
] as const;

export class DealListQueryDto extends DealFiltersDto {
  @IsOptional()
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  archived?: boolean;

  @IsOptional()
  @IsIn(LIST_SORTS)
  sort?: (typeof LIST_SORTS)[number];

  @IsOptional()
  @IsIn(['asc', 'desc'])
  dir?: 'asc' | 'desc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class StageColumnQueryDto extends BoardQueryDto {
  @ValidateIf((o) => !o.archived)
  @IsUUID()
  stageId?: string;

  /** The archived column, which has no one stage. */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  archived?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class StoreQueryDto {
  @IsUUID()
  storeId!: string;
}

export class CustomerMatchQueryDto {
  @IsUUID()
  storeId!: string;

  @IsString()
  @Length(1, 40)
  phone!: string;
}

// ---------------- Deals ----------------

export class NewCustomerDto {
  @IsString()
  @Length(1, 255)
  name!: string;

  @IsOptional()
  @IsString()
  @Length(0, 40)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  email?: string | null;
}

/** A catalogue variant, or a written-in line with a name. */
export class DealProductDto {
  @IsOptional()
  @IsUUID()
  variantId?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  name?: string | null;

  @IsInt()
  @Min(1)
  @Max(100000)
  quantity!: number;

  // Minor units. Left out, a catalogue line copies today's price.
  @IsOptional()
  @IsInt()
  @Min(0)
  unitPriceMinor?: number | null;
}

export class CreateDealDto {
  @IsUUID()
  storeId!: string;

  /** Left out, the stage's pipeline, or the store's first. */
  @IsOptional()
  @IsUUID()
  pipelineId?: string | null;

  @IsOptional()
  @IsUUID()
  customerId?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => NewCustomerDto)
  customer?: NewCustomerDto | null;

  // Left out, the deal is named after its products.
  @IsOptional()
  @IsString()
  @Length(0, 160)
  title?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  productInterest?: string | null;

  // Minor units (kobo for NGN). Left out, the value follows the products.
  @IsOptional()
  @IsInt()
  @Min(0)
  valueMinor?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DealProductDto)
  products?: DealProductDto[];

  @IsOptional()
  @IsIn(dealSourceEnum.enumValues)
  source?: DealSource;

  @IsOptional()
  @IsUUID()
  stageId?: string | null;

  @IsOptional()
  @IsUUID()
  ownerUserId?: string | null;

  @IsOptional()
  @Matches(DAY, { message: `nextFollowUpOn ${DAY_MESSAGE}` })
  nextFollowUpOn?: string | null;

  @IsOptional()
  @Matches(DAY, { message: `neededBy ${DAY_MESSAGE}` })
  neededBy?: string | null;

  /** The day it came in, when that was before today. */
  @IsOptional()
  @Matches(DAY, { message: `openedOn ${DAY_MESSAGE}` })
  openedOn?: string | null;
}

export class UpdateDealDto {
  @IsInt()
  @Min(1)
  version!: number;

  @IsOptional()
  @IsString()
  @Length(1, 160)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  productInterest?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  valueMinor?: number;

  @IsOptional()
  @IsBoolean()
  valueFollowsProducts?: boolean;

  @IsOptional()
  @IsIn(dealSourceEnum.enumValues)
  source?: DealSource;

  // Null leaves the deal unassigned, so @ValidateIf rather than @IsOptional.
  @ValidateIf((o) => o.ownerUserId !== null && o.ownerUserId !== undefined)
  @IsUUID()
  ownerUserId?: string | null;

  @ValidateIf((o) => o.neededBy !== null && o.neededBy !== undefined)
  @Matches(DAY, { message: `neededBy ${DAY_MESSAGE}` })
  neededBy?: string | null;
}

export class MoveDealDto {
  @IsUUID()
  stageId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;

  @IsOptional()
  @Matches(DAY, { message: `nextFollowUpOn ${DAY_MESSAGE}` })
  nextFollowUpOn?: string | null;

  @IsOptional()
  @IsIn(dealOnHoldReasonEnum.enumValues)
  onHoldReason?: DealOnHoldReason | null;

  @IsOptional()
  @IsIn(dealLostReasonEnum.enumValues)
  lostReason?: DealLostReason | null;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  lostNote?: string | null;
}

export class ReplaceDealProductsDto {
  @IsInt()
  @Min(1)
  version!: number;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DealProductDto)
  items!: DealProductDto[];
}

export class VersionDto {
  @IsInt()
  @Min(1)
  version!: number;
}

export class UndoMoveDto {
  @IsUUID()
  moveId!: string;
}

export class ArchiveDealDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class RestoreDealDto {
  @IsOptional()
  @Matches(DAY, { message: `nextFollowUpOn ${DAY_MESSAGE}` })
  nextFollowUpOn?: string | null;
}

// ---------------- Timeline ----------------

export class AttachmentDto {
  @IsString()
  @Length(1, 400)
  key!: string;

  @IsString()
  @Length(0, 200)
  name!: string;

  @IsString()
  @Length(1, 100)
  contentType!: string;
}

export class CreateActivityDto {
  @IsIn([
    'note',
    'call',
    'whatsapp',
    'instagram',
    'email',
    'visit',
    'follow_up',
  ])
  type!:
    | 'note'
    | 'call'
    | 'whatsapp'
    | 'instagram'
    | 'email'
    | 'visit'
    | 'follow_up';

  @IsOptional()
  @IsString()
  @Length(0, 5000)
  body?: string | null;

  @IsOptional()
  @IsISO8601()
  occurredAt?: string | null;

  @IsOptional()
  @Matches(DAY, { message: `dueOn ${DAY_MESSAGE}` })
  dueOn?: string | null;

  /** Follow-ups only: who it's for, when not the deal's owner. */
  @IsOptional()
  @IsUUID()
  assignedToUserId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AttachmentDto)
  attachments?: AttachmentDto[];
}

export class ActivitiesQueryDto {
  @IsOptional()
  @IsISO8601()
  before?: string;

  @IsOptional()
  @IsIn(['notes', 'activities', 'follow_ups', 'stages', 'files'])
  tab?: 'notes' | 'activities' | 'follow_ups' | 'stages' | 'files';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class UploadUrlDto {
  @IsString()
  @Length(1, 200)
  fileName!: string;

  @IsString()
  @Length(1, 100)
  contentType!: string;

  @IsInt()
  @Min(1)
  size!: number;
}

export class NextFollowUpDto {
  @Matches(DAY, { message: `dueOn ${DAY_MESSAGE}` })
  dueOn!: string;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  body?: string | null;
}

/** What happened on a follow-up, logged as it's ticked off. */
export class FollowUpOutcomeDto {
  @IsIn(['note', 'call', 'whatsapp', 'instagram', 'email', 'visit'])
  type!: 'note' | 'call' | 'whatsapp' | 'instagram' | 'email' | 'visit';

  @IsString()
  @Length(1, 5000)
  body!: string;
}

export class CompleteFollowUpDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => NextFollowUpDto)
  next?: NextFollowUpDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => FollowUpOutcomeDto)
  outcome?: FollowUpOutcomeDto | null;
}

export class SnoozeFollowUpDto {
  @Matches(DAY, { message: `dueOn ${DAY_MESSAGE}` })
  dueOn!: string;
}

export class SnoozeDealDto {
  @Matches(DAY, { message: `dueOn ${DAY_MESSAGE}` })
  dueOn!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

// ---------------- Bulk ----------------

export class BulkDealRefDto {
  @IsUUID()
  id!: string;

  @IsInt()
  @Min(1)
  version!: number;
}

export class BulkDealsDto {
  @IsIn(['move', 'owner', 'snooze', 'archive'])
  action!: 'move' | 'owner' | 'snooze' | 'archive';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BulkDealRefDto)
  deals!: BulkDealRefDto[];

  @ValidateIf((o) => o.action === 'move')
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @Matches(DAY, { message: `nextFollowUpOn ${DAY_MESSAGE}` })
  nextFollowUpOn?: string | null;

  @IsOptional()
  @IsIn(dealOnHoldReasonEnum.enumValues)
  onHoldReason?: DealOnHoldReason | null;

  @IsOptional()
  @IsIn(dealLostReasonEnum.enumValues)
  lostReason?: DealLostReason | null;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  lostNote?: string | null;

  // Null hands the deals to nobody.
  @ValidateIf((o) => o.action === 'owner' && o.ownerUserId !== null)
  @IsUUID()
  ownerUserId?: string | null;

  @ValidateIf((o) => o.action === 'snooze')
  @Matches(DAY, { message: `dueOn ${DAY_MESSAGE}` })
  dueOn?: string;
}

// ---------------- Quotes from a deal ----------------

export class NewDealFromQuoteDto {
  /** Left out, the store's first pipeline. */
  @IsOptional()
  @IsUUID()
  pipelineId?: string;

  /** Left out, the person asking. */
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;
}

export class AttachDealQuoteDto {
  @IsUUID()
  quoteId!: string;
}

export class CreateDealQuoteDto {
  /** Used over the customer's own email when given; neither is needed. */
  @IsOptional()
  @IsEmail()
  customerEmail?: string;

  @IsOptional()
  @IsString()
  @Length(0, 160)
  customerName?: string;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  paymentTerms?: string;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  customerNote?: string;
}

// ---------------- People on a deal ----------------

export class AddCollaboratorDto {
  @IsUUID()
  userId!: string;
}

// ---------------- Follow-ups ----------------

export class TeamActivityQueryDto {
  @IsUUID()
  storeId!: string;

  @IsOptional()
  @IsUUID()
  personId?: string;

  @IsOptional()
  @IsIn([
    'note',
    'call',
    'whatsapp',
    'instagram',
    'email',
    'visit',
    'follow_up',
  ])
  type?:
    | 'note'
    | 'call'
    | 'whatsapp'
    | 'instagram'
    | 'email'
    | 'visit'
    | 'follow_up';

  @IsOptional()
  @IsIn(['today', 'this_week', 'last_week', 'this_month'])
  period?: 'today' | 'this_week' | 'last_week' | 'this_month';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class FollowUpDueCountQueryDto {
  /** The store the admin's switcher is on; without it, every store the
   *  person works in. */
  @IsOptional()
  @IsUUID()
  storeId?: string;
}

export class FollowUpListQueryDto {
  @IsOptional()
  @IsIn(['due', 'upcoming', 'done'])
  tab?: 'due' | 'upcoming' | 'done';

  /** Left out, every store the person works in. */
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsIn(['mine', 'everyone'])
  whose?: 'mine' | 'everyone';

  @IsOptional()
  @IsString()
  @Length(0, 100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
