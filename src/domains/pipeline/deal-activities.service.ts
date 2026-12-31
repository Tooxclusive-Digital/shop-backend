import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  AnyColumn,
  SQL,
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  automationActions,
  dealActivities,
  deals,
  pipelineStages,
  users,
} from 'src/infrastructure/drizzle/schema';
import type { DealAttachment } from 'src/infrastructure/drizzle/schema/pipeline/pipeline.schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { DealAccessService, DealActor } from './deal-access.service';
import { AutomationSettingsService } from 'src/domains/automations/automation-settings.service';
import {
  createFollowUp,
  syncNextFollowUp,
  tickOffDueFollowUps,
} from './deal-follow-ups';
import {
  addCollaborator,
  isCollaborator,
  logPeopleChange,
  personNames,
} from './deal-collaborators';
import { DealNotifier } from './deal-notifier.service';
import { isDay, lagosToday } from './follow-up-rules';
import {
  ActivitiesQueryInput,
  CreateActivityInput,
  TimelineTab,
} from './inputs';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;

// Chat screenshots, photos, voice notes and documents. Nothing that runs.
const ALLOWED_TYPES = [/^image\//, /^audio\//, /^application\/pdf$/];

const LOGGABLE = [
  'note',
  'call',
  'whatsapp',
  'instagram',
  'email',
  'visit',
  'follow_up',
] as const;

/** Being in touch with the customer: anything logged but a note. */
const CONTACTS: readonly string[] = [
  'call',
  'whatsapp',
  'instagram',
  'email',
  'visit',
];

/** What each of the timeline's tabs holds. */
const TABS: Record<TimelineTab, SQL> = {
  notes: eq(dealActivities.type, 'note'),
  activities: inArray(dealActivities.type, [
    'call',
    'whatsapp',
    'instagram',
    'email',
    'visit',
  ]),
  follow_ups: eq(dealActivities.type, 'follow_up'),
  // Where it opened, then every move.
  stages: inArray(dealActivities.type, ['created', 'stage_change']),
  files: sql`jsonb_array_length(${dealActivities.attachments}) > 0`,
};

const creators = alias(users, 'creators');
const assignees = alias(users, 'assignees');
const fullName = (t: { firstName: AnyColumn; lastName: AnyColumn }) =>
  sql<
    string | null
  >`nullif(trim(concat_ws(' ', ${t.firstName}, ${t.lastName})), '')`;

@Injectable()
export class DealActivitiesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly aws: AwsService,
    private readonly notifier: DealNotifier,
    private readonly automations: AutomationSettingsService,
  ) {}

  private prefix(companyId: string, dealId: string) {
    return `companies/${companyId}/deals/${dealId}/`;
  }

  /**
   * The timeline, newest first. Follow-ups a move or a lost deal closed
   * are left out: they never happened, so they aren't history.
   */
  async list(
    actor: DealActor,
    dealId: string,
    opts: ActivitiesQueryInput = {},
  ) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    const limit = Math.min(opts.limit ?? 50, 100);
    const kept = and(
      eq(dealActivities.dealId, deal.id),
      isNull(dealActivities.cancelledAt),
    );

    const rows = await this.db
      .select({
        id: dealActivities.id,
        type: dealActivities.type,
        body: dealActivities.body,
        occurredAt: dealActivities.occurredAt,
        dueAt: dealActivities.dueAt,
        doneAt: dealActivities.doneAt,
        attachments: dealActivities.attachments,
        meta: dealActivities.meta,
        createdByUserId: dealActivities.createdByUserId,
        createdByName: fullName(creators),
        createdByEmail: creators.email,
        assignedToUserId: dealActivities.assignedToUserId,
        assignedToName: fullName(assignees),
      })
      .from(dealActivities)
      .leftJoin(creators, eq(creators.id, dealActivities.createdByUserId))
      .leftJoin(assignees, eq(assignees.id, dealActivities.assignedToUserId))
      .where(
        and(
          kept,
          opts.tab ? TABS[opts.tab] : undefined,
          opts.before
            ? lt(dealActivities.occurredAt, new Date(opts.before))
            : undefined,
        ),
      )
      .orderBy(desc(dealActivities.occurredAt), desc(dealActivities.id))
      .limit(limit + 1)
      .execute();

    const page = rows.slice(0, limit);
    return {
      activities: await Promise.all(
        page.map(async (r) => ({
          id: r.id,
          type: r.type,
          body: r.body,
          occurredAt: r.occurredAt,
          dueAt: r.dueAt,
          doneAt: r.doneAt,
          meta: this.publicMeta(r.meta),
          createdBy: r.createdByUserId
            ? {
                id: r.createdByUserId,
                name: r.createdByName ?? r.createdByEmail ?? '',
              }
            : null,
          assignedTo: r.assignedToUserId
            ? { id: r.assignedToUserId, name: r.assignedToName ?? '' }
            : null,
          attachments: await this.signAttachments(r.attachments ?? []),
        })),
      ),
      hasMore: rows.length > limit,
      // With the first page: how much is under each tab.
      ...(opts.before ? {} : { counts: await this.counts(kept) }),
    };
  }

  private async counts(kept: SQL | undefined) {
    const [c] = await this.db
      .select({
        notes: sql<number>`count(*) filter (where ${TABS.notes})::int`,
        activities: sql<number>`count(*) filter (where ${TABS.activities})::int`,
        followUps: sql<number>`count(*) filter (where ${TABS.follow_ups})::int`,
        stages: sql<number>`count(*) filter (where ${TABS.stages})::int`,
        files: sql<number>`coalesce(sum(jsonb_array_length(${dealActivities.attachments})), 0)::int`,
      })
      .from(dealActivities)
      .where(kept)
      .execute();
    return c;
  }

  /** Logs a call, a visit, a note or a new follow-up on the deal. */
  async create(actor: DealActor, dealId: string, input: CreateActivityInput) {
    if (!LOGGABLE.includes(input.type)) {
      throw new BadRequestException("That isn't something you can log");
    }
    const body = input.body?.trim() || null;
    const files = input.attachments ?? [];
    if (files.length > MAX_ATTACHMENTS) {
      throw new BadRequestException(
        `Attach up to ${MAX_ATTACHMENTS} files at a time`,
      );
    }
    if (input.type === 'follow_up') {
      if (!input.dueOn || !isDay(input.dueOn) || input.dueOn < lagosToday()) {
        throw new BadRequestException(
          'Pick today or a later day for the follow-up',
        );
      }
    } else if (!body && !files.length) {
      throw new BadRequestException('Write something or attach a file');
    }

    const visible = await this.access.getVisibleDeal(actor, dealId);
    const attachments = await this.checkAttachments(
      actor.companyId,
      visible.id,
      files,
    );

    const created = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (deal.archivedAt) {
        throw new BadRequestException('Restore this deal to add to it');
      }

      let id: string;
      let assignee: string | null = null;
      if (input.type === 'follow_up') {
        assignee = await this.followUpFor(tx, actor, deal, input);
        const row = await createFollowUp(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          day: input.dueOn!,
          body,
          assignedToUserId: assignee,
          createdByUserId: actor.id,
        });
        id = row.id;
      } else {
        const occurredAt = input.occurredAt
          ? new Date(input.occurredAt)
          : new Date();
        if (Number.isNaN(occurredAt.getTime()) || occurredAt > new Date()) {
          throw new BadRequestException("That time hasn't happened yet");
        }
        const [row] = await tx
          .insert(dealActivities)
          .values({
            companyId: deal.companyId,
            dealId: deal.id,
            type: input.type,
            body,
            occurredAt,
            attachments,
            createdByUserId: actor.id,
          })
          .returning({ id: dealActivities.id })
          .execute();
        id = row.id;
        if (CONTACTS.includes(input.type)) {
          await this.tickOff(tx, actor.id, deal, id, occurredAt);
        }
      }

      await syncNextFollowUp(tx, deal.id);
      const [bumped] = await tx
        .update(deals)
        .set({ version: deal.version + 1, updatedAt: new Date() })
        .where(eq(deals.id, deal.id))
        .returning({ version: deals.version })
        .execute();
      return { id, version: bumped.version as number, assignee };
    });

    // Handing out a follow-up tells the person it's for.
    if (input.type === 'follow_up' && created.assignee) {
      await this.notifier.followUpAssigned(actor, {
        dealId,
        userId: created.assignee,
        dueOn: input.dueOn!,
        body,
      });
    }
    return { id: created.id, version: created.version };
  }

  /**
   * A message that went to the customer from Automations: sent by a
   * person, or (with no user) by SalesCenta itself. On the timeline like
   * one logged by hand, and the follow-up it answers is ticked off.
   */
  async recordMessage(params: {
    dealId: string;
    type: 'whatsapp' | 'email';
    body: string;
    userId: string | null;
    rule: string;
  }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [deal] = await tx
        .select()
        .from(deals)
        .where(eq(deals.id, params.dealId))
        .for('update')
        .limit(1)
        .execute();
      if (!deal || deal.archivedAt) return;
      const now = new Date();
      const [row] = await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: params.type,
          body: params.body,
          occurredAt: now,
          createdByUserId: params.userId,
          meta: { automation: params.rule },
        })
        .returning({ id: dealActivities.id })
        .execute();
      await this.tickOff(tx, params.userId, deal, row.id, now);
      await syncNextFollowUp(tx, deal.id);
      await tx
        .update(deals)
        .set({ version: deal.version + 1, updatedAt: now })
        .where(eq(deals.id, deal.id))
        .execute();
    });
  }

  /**
   * Logging a call or a message ticks off the follow-up it was for, where
   * the store has "Keep deals up to date" on, so nobody has to do both.
   */
  private async tickOff(
    tx: any,
    userId: string | null,
    deal: typeof deals.$inferSelect,
    activityId: string,
    contactAt: Date,
  ) {
    const { mode, config } = await this.automations.get(
      deal.storeId,
      'deals',
      tx,
    );
    if (mode === 'off' || config.tick === 'never') return;
    const [stage] = await tx
      .select({
        type: pipelineStages.type,
        followUpDays: pipelineStages.followUpDays,
        followUpOnNeededBy: pipelineStages.followUpOnNeededBy,
      })
      .from(pipelineStages)
      .where(eq(pipelineStages.id, deal.stageId))
      .limit(1)
      .execute();
    const ticked = await tickOffDueFollowUps(tx, {
      deal,
      stage: stage ?? null,
      userId,
      contactAt,
    });
    if (!ticked) return;
    await tx
      .insert(automationActions)
      .values({
        companyId: deal.companyId,
        storeId: deal.storeId,
        rule: 'deals',
        subjectId: deal.id,
        step: 'tick',
        dedupeKey: `deals:tick:${activityId}`,
        status: 'done',
        dealId: deal.id,
        data: { count: ticked },
      })
      .onConflictDoNothing()
      .execute();
  }

  /**
   * Who a new follow-up is for: the owner unless someone is named. Anyone
   * already on the deal can be named; naming someone who isn't adds them,
   * which only the owner or a manager can do.
   */
  private async followUpFor(
    tx: any,
    actor: DealActor,
    deal: typeof deals.$inferSelect,
    input: CreateActivityInput,
  ): Promise<string | null> {
    const target = input.assignedToUserId;
    if (!target || target === deal.ownerUserId) return deal.ownerUserId;
    if (await isCollaborator(tx, deal.id, target)) return target;

    if (!this.access.canManagePeople(actor, deal)) {
      throw new ForbiddenException(
        "Only the deal's owner or a manager can give a follow-up to someone who isn't on the deal",
      );
    }
    await this.access.assertAssignable(deal.companyId, deal.storeId, target);
    await addCollaborator(tx, {
      dealId: deal.id,
      userId: target,
      addedByUserId: actor.id,
    });
    await logPeopleChange(tx, {
      companyId: deal.companyId,
      dealId: deal.id,
      actorId: actor.id,
      change: 'added',
      person: {
        id: target,
        name: (await personNames(tx, [target])).get(target) ?? '',
      },
    });
    return target;
  }

  /**
   * A presigned PUT so the browser sends the file straight to S3,
   * private: a chat screenshot is a customer's personal data, so it is
   * only ever read through a short-lived signed URL after the access
   * check.
   */
  async uploadUrl(
    actor: DealActor,
    dealId: string,
    file: { fileName: string; contentType: string; size: number },
  ) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    if (!ALLOWED_TYPES.some((re) => re.test(file.contentType ?? ''))) {
      throw new BadRequestException(
        'Attach a photo, a screenshot, a voice note or a PDF',
      );
    }
    if (!(file.size > 0) || file.size > MAX_ATTACHMENT_BYTES) {
      throw new BadRequestException('Each file can be up to 10 MB');
    }

    const safeName = (file.fileName ?? 'file')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(-80);

    return this.aws.createPresignedPutUrl({
      key: `${this.prefix(actor.companyId, deal.id)}${Date.now()}-${safeName}`,
      contentType: file.contentType,
      publicRead: false,
    });
  }

  /**
   * Every key must be one this deal's upload route handed out, and the
   * object must really be there and within the size limit: the presigned
   * PUT can't enforce size itself.
   */
  private async checkAttachments(
    companyId: string,
    dealId: string,
    files: { key: string; name: string; contentType: string }[],
  ): Promise<DealAttachment[]> {
    const prefix = this.prefix(companyId, dealId);
    return Promise.all(
      files.map(async (f) => {
        if (!f.key?.startsWith(prefix) || f.key.includes('..')) {
          throw new BadRequestException('That file belongs to another deal');
        }
        let head: { contentType: string | null; contentLength: number | null };
        try {
          head = await this.aws.headObject(f.key);
        } catch {
          throw new BadRequestException(
            `${f.name || 'A file'} didn't finish uploading. Try again.`,
          );
        }
        if (!head.contentLength || head.contentLength > MAX_ATTACHMENT_BYTES) {
          throw new BadRequestException('Each file can be up to 10 MB');
        }
        return {
          key: f.key,
          name: (f.name || f.key.split('/').pop() || 'file').slice(0, 120),
          size: head.contentLength,
          contentType: head.contentType ?? f.contentType,
        };
      }),
    );
  }

  private async signAttachments(files: DealAttachment[]) {
    return Promise.all(
      files.map(async (f) => {
        let url: string | null = null;
        try {
          url = await this.aws.getSignedUrl(f.key, 300);
        } catch {
          // A missing object shouldn't take the timeline down with it.
        }
        return {
          name: f.name,
          size: f.size,
          contentType: f.contentType,
          url,
        };
      }),
    );
  }

  /** Undo bookkeeping stays on the server. */
  private publicMeta(meta: Record<string, unknown> | null) {
    if (!meta) return null;
    const { undo, ...rest } = meta as Record<string, unknown>;
    void undo;
    return rest;
  }
}
