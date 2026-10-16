import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  dealActivities,
  deals,
  pipelines,
  pipelineStages,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import type { PipelineStageType } from 'src/infrastructure/drizzle/schema/enum.schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import {
  findTemplate,
  PIPELINE_TEMPLATES,
  suggestedTemplateKey,
  type TemplateStage,
} from './pipeline-templates';
import {
  ApplyTemplateInput,
  CreatePipelineInput,
  CreateStageInput,
  UpdateStageInput,
} from './inputs';

export type StageRow = {
  id: string;
  pipelineId: string;
  name: string;
  position: number;
  type: PipelineStageType;
  trigger: string | null;
  followUpDays: number | null;
  followUpOnNeededBy: boolean;
  winProbability: number;
  afterWonFollowUps: { days: number; title: string }[];
  dealCount: number;
};

export type PipelineRow = {
  id: string;
  storeId: string;
  name: string;
  templateKey: string;
  position: number;
};

/** The first pipeline a store sets up, before anyone renames it. */
export const FIRST_PIPELINE_NAME = 'Sales';

// A pipeline can't work without somewhere for a deal to be in progress,
// won or lost, so the last stage of each kind can't be archived.
const REQUIRED_TYPES: PipelineStageType[] = ['open', 'won', 'lost'];

const LIVE_TYPES: PipelineStageType[] = ['open', 'on_hold'];

@Injectable()
export class PipelineService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly auditService: AuditLogService,
  ) {}

  // ---------------- Reads ----------------

  /**
   * The store's pipelines and one pipeline's stages (the one asked for,
   * else the first), or what the picker needs to set the first one up.
   * The templates come back either way: a new pipeline, or a new
   * template on an old one, can start from any of them.
   */
  async getPipeline(actor: DealActor, storeId: string, pipelineId?: string) {
    await this.access.assertStoreAccess(actor, storeId);
    const list = await this.listPipelines(actor, storeId);

    if (!list.length) {
      const [company] = await this.db
        .select({ industry: companies.industry })
        .from(companies)
        .where(eq(companies.id, actor.companyId))
        .limit(1)
        .execute();

      return {
        storeId,
        isSetUp: false as const,
        suggestedTemplateKey: suggestedTemplateKey(company?.industry),
        templates: PIPELINE_TEMPLATES,
        pipelines: [],
        pipelineId: null,
        stages: [] as StageRow[],
        websiteLeads: { pipelineId: null, ownerUserId: null },
      };
    }

    // A link to a pipeline archived since opens the first one instead.
    const current = list.find((p) => p.id === pipelineId) ?? list[0];
    return {
      storeId,
      isSetUp: true as const,
      templates: PIPELINE_TEMPLATES,
      pipelines: list,
      pipelineId: current.id,
      templateKey: current.templateKey,
      stages: await this.listStages(actor.companyId, current.id),
      websiteLeads: await this.websiteLeadsSetting(actor.companyId, storeId),
    };
  }

  /**
   * The store's live pipelines in order, each with the live deals this
   * person can see in it, for the switcher.
   */
  async listPipelines(actor: DealActor, storeId: string) {
    const rows = await this.db
      .select({
        id: pipelines.id,
        name: pipelines.name,
        templateKey: pipelines.templateKey,
        position: pipelines.position,
        websiteLeads: pipelines.websiteLeads,
        stageCount: sql<number>`(
          SELECT count(*)::int FROM ${pipelineStages} AS s
          WHERE s.pipeline_id = ${pipelines}.id AND s.archived_at IS NULL
        )`,
      })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.companyId, actor.companyId),
          eq(pipelines.storeId, storeId),
          isNull(pipelines.archivedAt),
        ),
      )
      .orderBy(asc(pipelines.position), asc(pipelines.createdAt))
      .execute();
    if (!rows.length) return [];

    const live = await this.db
      .select({
        pipelineId: deals.pipelineId,
        count: sql<number>`count(*)::int`,
        totalMinor: sql<string>`coalesce(sum(${deals.valueMinor}), 0)`,
      })
      .from(deals)
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .where(
        and(
          this.access.scope(actor),
          eq(deals.storeId, storeId),
          isNull(deals.archivedAt),
          inArray(pipelineStages.type, LIVE_TYPES),
        ),
      )
      .groupBy(deals.pipelineId)
      .execute();
    const byPipeline = new Map(live.map((r) => [r.pipelineId, r]));

    return rows.map((r) => ({
      ...r,
      stageCount: Number(r.stageCount),
      liveDealCount: Number(byPipeline.get(r.id)?.count ?? 0),
      liveTotalMinor: Number(byPipeline.get(r.id)?.totalMinor ?? 0),
    }));
  }

  /**
   * The pipeline a board, list or new deal is for: the one named, or the
   * store's first. Null when the store hasn't set one up.
   */
  async resolvePipeline(
    companyId: string,
    storeId: string,
    pipelineId?: string | null,
    tx: TxOrDb = this.db,
  ): Promise<PipelineRow | null> {
    const [row] = await tx
      .select({
        id: pipelines.id,
        storeId: pipelines.storeId,
        name: pipelines.name,
        templateKey: pipelines.templateKey,
        position: pipelines.position,
      })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.companyId, companyId),
          eq(pipelines.storeId, storeId),
          isNull(pipelines.archivedAt),
          pipelineId ? eq(pipelines.id, pipelineId) : undefined,
        ),
      )
      .orderBy(asc(pipelines.position), asc(pipelines.createdAt))
      .limit(1)
      .execute();
    if (!row && pipelineId) throw new NotFoundException('Pipeline not found');
    return row ?? null;
  }

  /** A pipeline's live stages in board order, with their live deals. */
  async listStages(
    companyId: string,
    pipelineId: string,
    tx: TxOrDb = this.db,
  ): Promise<StageRow[]> {
    const rows = await tx
      .select({
        id: pipelineStages.id,
        pipelineId: pipelineStages.pipelineId,
        name: pipelineStages.name,
        position: pipelineStages.position,
        type: pipelineStages.type,
        trigger: pipelineStages.trigger,
        followUpDays: pipelineStages.followUpDays,
        followUpOnNeededBy: pipelineStages.followUpOnNeededBy,
        winProbability: pipelineStages.winProbability,
        afterWonFollowUps: pipelineStages.afterWonFollowUps,
        // Spelled out with an alias: in a single-table select drizzle
        // leaves column names unqualified, and "id" inside the subquery
        // would then mean the deal's id, not the stage's.
        dealCount: sql<number>`(
          SELECT count(*)::int FROM ${deals} AS d
          WHERE d.stage_id = ${pipelineStages}.id
            AND d.archived_at IS NULL
        )`,
      })
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.companyId, companyId),
          eq(pipelineStages.pipelineId, pipelineId),
          isNull(pipelineStages.archivedAt),
        ),
      )
      .orderBy(asc(pipelineStages.position))
      .execute();

    return rows.map((r) => ({ ...r, dealCount: Number(r.dealCount) }));
  }

  /** Stages taken out of a pipeline, latest first, to restore. */
  async listRemovedStages(actor: DealActor, pipelineId: string) {
    const pipeline = await this.getPipelineRow(actor, pipelineId);
    const rows = await this.db
      .select({
        id: pipelineStages.id,
        name: pipelineStages.name,
        type: pipelineStages.type,
        archivedAt: pipelineStages.archivedAt,
        archivedBy: sql<
          string | null
        >`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`,
      })
      .from(pipelineStages)
      .leftJoin(users, eq(users.id, pipelineStages.archivedByUserId))
      .where(
        and(
          eq(pipelineStages.pipelineId, pipeline.id),
          isNotNull(pipelineStages.archivedAt),
        ),
      )
      .orderBy(desc(pipelineStages.archivedAt))
      .execute();
    return rows;
  }

  // ---------------- Pipelines ----------------

  /** The store's first pipeline, from the template picked on first open. */
  async setupFromTemplate(
    actor: DealActor,
    storeId: string,
    templateKey: string,
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, storeId);
    const template = findTemplate(templateKey);
    if (!template) throw new BadRequestException('Unknown template');
    await this.assertStoreInCompany(actor.companyId, storeId);

    const created = await this.db.transaction(async (tx) => {
      // Two people opening the picker at once both get here; the lock
      // lets only one make the first pipeline.
      await this.lockStore(tx, storeId);
      const existing = await this.resolvePipeline(
        actor.companyId,
        storeId,
        null,
        tx,
      );
      if (existing) {
        throw new ConflictException('This store already has a pipeline');
      }
      // The first pipeline takes the website's enquiries until the
      // merchant points them elsewhere or turns them off.
      return this.insertPipeline(tx, actor.companyId, storeId, {
        name: FIRST_PIPELINE_NAME,
        templateKey,
        position: 0,
        stages: template.stages,
        websiteLeads: true,
      });
    });

    await this.audit(user, ip, {
      action: 'create',
      entity: 'pipeline',
      entityId: created.id,
      details: `Set up the pipeline from the ${template.name} template`,
      changes: { companyId: actor.companyId, storeId, templateKey },
    });
    return this.getPipeline(actor, storeId, created.id);
  }

  /**
   * Another pipeline for the store, from a template or as a copy of one
   * of its pipelines' stages (not its deals).
   */
  async createPipeline(
    actor: DealActor,
    input: CreatePipelineInput,
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, input.storeId);
    await this.assertStoreInCompany(actor.companyId, input.storeId);
    const name = this.cleanName(input.name, 'pipeline');
    if (!!input.templateKey === !!input.copyFromPipelineId) {
      throw new BadRequestException(
        'Start from a template or from one of your pipelines',
      );
    }

    const created = await this.db.transaction(async (tx) => {
      await this.lockStore(tx, input.storeId);
      const list = await this.livePipelines(tx, actor.companyId, input.storeId);
      this.assertPipelineNameFree(list, name);

      let templateKey: string;
      let stages: TemplateStage[];
      if (input.templateKey) {
        const template = findTemplate(input.templateKey);
        if (!template) throw new BadRequestException('Unknown template');
        templateKey = template.key;
        stages = template.stages;
      } else {
        const source = list.find((p) => p.id === input.copyFromPipelineId);
        if (!source) throw new NotFoundException('Pipeline not found');
        templateKey = source.templateKey;
        stages = (await this.listStages(actor.companyId, source.id, tx)).map(
          (s) => ({
            name: s.name,
            type: s.type,
            trigger: s.trigger as TemplateStage['trigger'],
            followUpDays: s.followUpDays,
            followUpOnNeededBy: s.followUpOnNeededBy,
            winProbability: s.winProbability,
            afterWonFollowUps: s.afterWonFollowUps,
          }),
        );
      }

      const position = list.length
        ? Math.max(...list.map((p) => p.position)) + 1
        : 0;
      return this.insertPipeline(tx, actor.companyId, input.storeId, {
        name,
        templateKey,
        position,
        stages,
      });
    });

    await this.audit(user, ip, {
      action: 'create',
      entity: 'pipeline',
      entityId: created.id,
      details: `Added the pipeline ${name}`,
      changes: { companyId: actor.companyId, ...input },
    });
    return this.getPipeline(actor, input.storeId, created.id);
  }

  async renamePipeline(
    actor: DealActor,
    pipelineId: string,
    rawName: string,
    user?: User,
    ip?: string,
  ) {
    const pipeline = await this.getPipelineRow(actor, pipelineId);
    const name = this.cleanName(rawName, 'pipeline');
    const list = await this.livePipelines(
      this.db,
      actor.companyId,
      pipeline.storeId,
    );
    this.assertPipelineNameFree(list, name, pipeline.id);

    await this.db
      .update(pipelines)
      .set({ name, updatedAt: new Date() })
      .where(eq(pipelines.id, pipeline.id))
      .execute();

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline',
      entityId: pipeline.id,
      details: `Renamed the pipeline ${pipeline.name} to ${name}`,
      changes: { companyId: actor.companyId, from: pipeline.name, to: name },
    });
    return this.getPipeline(actor, pipeline.storeId, pipeline.id);
  }

  async reorderPipelines(
    actor: DealActor,
    storeId: string,
    pipelineIds: string[],
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, storeId);
    await this.db.transaction(async (tx) => {
      const list = await this.livePipelines(tx, actor.companyId, storeId);
      this.assertWholeList(
        list.map((p) => p.id),
        pipelineIds,
      );
      for (const [position, id] of pipelineIds.entries()) {
        await tx
          .update(pipelines)
          .set({ position, updatedAt: new Date() })
          .where(eq(pipelines.id, id))
          .execute();
      }
    });

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline',
      entityId: storeId,
      details: 'Reordered the pipelines',
      changes: { companyId: actor.companyId, storeId, pipelineIds },
    });
    return this.getPipeline(actor, storeId, pipelineIds[0]);
  }

  /**
   * Takes a pipeline away once it has no live deals. Won and lost deals
   * stay in it; a store always keeps one pipeline.
   */
  async archivePipeline(
    actor: DealActor,
    pipelineId: string,
    user?: User,
    ip?: string,
  ) {
    const pipeline = await this.getPipelineRow(actor, pipelineId);

    await this.db.transaction(async (tx) => {
      await this.lockStore(tx, pipeline.storeId);
      const list = await this.livePipelines(
        tx,
        actor.companyId,
        pipeline.storeId,
      );
      if (list.length <= 1) {
        throw new BadRequestException('A store keeps at least one pipeline');
      }
      // Every live deal, not just the ones this person can see.
      const [live] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(
          and(
            eq(deals.pipelineId, pipeline.id),
            isNull(deals.archivedAt),
            inArray(pipelineStages.type, LIVE_TYPES),
          ),
        )
        .execute();
      const n = Number(live?.n ?? 0);
      if (n > 0) {
        throw new BadRequestException(
          `Move the ${n} live ${n === 1 ? 'deal' : 'deals'} in ${pipeline.name} to another pipeline first`,
        );
      }
      const [leads] = await tx
        .select({
          on: pipelines.websiteLeads,
          ownerUserId: pipelines.leadOwnerUserId,
        })
        .from(pipelines)
        .where(eq(pipelines.id, pipeline.id))
        .execute();
      await tx
        .update(pipelines)
        .set({
          archivedAt: new Date(),
          updatedAt: new Date(),
          websiteLeads: false,
          leadOwnerUserId: null,
        })
        .where(eq(pipelines.id, pipeline.id))
        .execute();
      // Website enquiries carry on, into the first pipeline left, rather
      // than stopping without anyone noticing.
      if (leads?.on) {
        const next = list.find((p) => p.id !== pipeline.id)!;
        await tx
          .update(pipelines)
          .set({
            websiteLeads: true,
            leadOwnerUserId: leads.ownerUserId,
            updatedAt: new Date(),
          })
          .where(eq(pipelines.id, next.id))
          .execute();
      }
    });

    await this.audit(user, ip, {
      action: 'delete',
      entity: 'pipeline',
      entityId: pipeline.id,
      details: `Archived the pipeline ${pipeline.name}`,
      changes: { companyId: actor.companyId, pipeline },
    });
    return this.getPipeline(actor, pipeline.storeId);
  }

  // ---------------- Website leads ----------------

  /**
   * Where the store's website enquiries and quote requests open deals,
   * and whose they are: one pipeline or none, and an owner or nobody.
   */
  async websiteLeadsSetting(
    companyId: string,
    storeId: string,
    tx: TxOrDb = this.db,
  ): Promise<{ pipelineId: string | null; ownerUserId: string | null }> {
    const [row] = await tx
      .select({
        pipelineId: pipelines.id,
        ownerUserId: pipelines.leadOwnerUserId,
      })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.companyId, companyId),
          eq(pipelines.storeId, storeId),
          eq(pipelines.websiteLeads, true),
          isNull(pipelines.archivedAt),
        ),
      )
      .limit(1)
      .execute();
    return row ?? { pipelineId: null, ownerUserId: null };
  }

  /**
   * Points the store's website leads at a pipeline (null turns them
   * off), with the owner each new one goes to (null: nobody, for a
   * manager to hand out).
   */
  async setWebsiteLeads(
    actor: DealActor,
    input: {
      storeId: string;
      pipelineId: string | null;
      ownerUserId: string | null;
    },
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, input.storeId);
    if (!input.pipelineId && input.ownerUserId) {
      throw new BadRequestException(
        'Pick the pipeline website leads go into first',
      );
    }
    if (input.ownerUserId) {
      await this.access.assertAssignable(
        actor.companyId,
        input.storeId,
        input.ownerUserId,
      );
    }

    await this.db.transaction(async (tx) => {
      await this.lockStore(tx, input.storeId);
      const list = await this.livePipelines(tx, actor.companyId, input.storeId);
      if (input.pipelineId && !list.some((p) => p.id === input.pipelineId)) {
        throw new NotFoundException('Pipeline not found');
      }
      // Off everywhere, then on in the one picked: the index allows one.
      await tx
        .update(pipelines)
        .set({ websiteLeads: false, leadOwnerUserId: null })
        .where(
          and(
            eq(pipelines.companyId, actor.companyId),
            eq(pipelines.storeId, input.storeId),
            eq(pipelines.websiteLeads, true),
          ),
        )
        .execute();
      if (input.pipelineId) {
        await tx
          .update(pipelines)
          .set({
            websiteLeads: true,
            leadOwnerUserId: input.ownerUserId,
            updatedAt: new Date(),
          })
          .where(eq(pipelines.id, input.pipelineId))
          .execute();
      }
    });

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline',
      entityId: input.pipelineId ?? input.storeId,
      details: input.pipelineId
        ? 'Changed where website leads go'
        : 'Turned off deals for website leads',
      changes: { companyId: actor.companyId, ...input },
    });
    return this.websiteLeadsSetting(actor.companyId, input.storeId);
  }

  /**
   * Gives a pipeline a template's stages. A stage of the same name stays
   * as it is, with its deals and settings; the template's other stages
   * are added; every other stage is removed (archived, so it can be
   * restored), its deals moving first to the stage the merchant picked.
   */
  async applyTemplate(
    actor: DealActor,
    pipelineId: string,
    input: ApplyTemplateInput,
    user?: User,
    ip?: string,
  ) {
    const pipeline = await this.getPipelineRow(actor, pipelineId);
    const template = findTemplate(input.templateKey);
    if (!template) throw new BadRequestException('Unknown template');
    const moves = input.moves ?? [];

    const summary = await this.db.transaction(async (tx) => {
      await this.lockStore(tx, pipeline.storeId);
      const stages = await this.listStages(actor.companyId, pipeline.id, tx);
      const byName = new Map(stages.map((s) => [s.name.toLowerCase(), s]));

      // The template's order, each stage either kept or new.
      const placed: { id: string; name: string; type: PipelineStageType }[] =
        [];
      for (const [position, t] of template.stages.entries()) {
        const kept = byName.get(t.name.toLowerCase());
        if (kept) {
          await tx
            .update(pipelineStages)
            .set({ position, updatedAt: new Date() })
            .where(eq(pipelineStages.id, kept.id))
            .execute();
          placed.push({ id: kept.id, name: kept.name, type: kept.type });
        } else {
          const [row] = await this.insertStages(
            tx,
            actor.companyId,
            pipeline.storeId,
            pipeline.id,
            [t],
            position,
          );
          placed.push({ id: row.id, name: row.name, type: row.type });
        }
      }

      const keptIds = new Set(placed.map((p) => p.id));
      const leaving = stages.filter((s) => !keptIds.has(s.id));
      let movedDeals = 0;
      for (const stage of leaving) {
        if (stage.dealCount > 0) {
          const move = moves.find((m) => m.fromStageId === stage.id);
          if (!move) {
            throw new BadRequestException(
              `Pick where the ${stage.dealCount} ${stage.dealCount === 1 ? 'deal' : 'deals'} in ${stage.name} go`,
            );
          }
          const target = placed.find(
            (p) => p.name.toLowerCase() === move.toStageName.toLowerCase(),
          );
          if (!target) {
            throw new BadRequestException(
              `${move.toStageName} isn't one of the ${template.name} stages`,
            );
          }
          this.assertRehomeAllowed(stage, target);
          movedDeals += await this.rehomeDeals(tx, actor, stage, target);
        }
        await this.archiveStageRow(tx, actor, stage.id);
      }

      await tx
        .update(pipelines)
        .set({ templateKey: template.key, updatedAt: new Date() })
        .where(eq(pipelines.id, pipeline.id))
        .execute();

      return {
        added: placed
          .filter((p) => !stages.some((s) => s.id === p.id))
          .map((p) => p.name),
        removed: leaving.map((s) => s.name),
        movedDeals,
      };
    });

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline',
      entityId: pipeline.id,
      details: `Changed ${pipeline.name} to the ${template.name} template`,
      changes: {
        companyId: actor.companyId,
        templateKey: template.key,
        ...summary,
      },
    });
    return this.getPipeline(actor, pipeline.storeId, pipeline.id);
  }

  // ---------------- Stages ----------------

  async createStage(
    actor: DealActor,
    input: CreateStageInput,
    user?: User,
    ip?: string,
  ) {
    const pipeline = await this.getPipelineRow(actor, input.pipelineId);
    const name = this.cleanName(input.name, 'stage');
    this.assertStageNumbers(input);

    const created = await this.db.transaction(async (tx) => {
      const stages = await this.listStages(actor.companyId, pipeline.id, tx);
      if (!stages.length) {
        throw new BadRequestException('Set up the pipeline first');
      }
      this.assertNameFree(stages, name);

      let position: number;
      const anchorId = input.afterStageId ?? input.beforeStageId;
      if (anchorId) {
        const anchor = stages.find((s) => s.id === anchorId);
        if (!anchor) {
          throw new BadRequestException("That stage isn't in this pipeline");
        }
        position = input.afterStageId ? anchor.position + 1 : anchor.position;
      } else {
        // A new open stage goes after the last open one, so it lands
        // inside the flow rather than after Won and Lost.
        const lastOpen = [...stages].reverse().find((s) => s.type === 'open');
        position =
          input.type === 'open' && lastOpen
            ? lastOpen.position + 1
            : stages[stages.length - 1].position + 1;
      }

      // Removed stages move too, so one restored lands where it was.
      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} + 1` })
        .where(
          and(
            eq(pipelineStages.pipelineId, pipeline.id),
            gte(pipelineStages.position, position),
          ),
        )
        .execute();

      const [row] = await this.insertStages(
        tx,
        actor.companyId,
        pipeline.storeId,
        pipeline.id,
        [
          {
            name,
            type: input.type,
            followUpDays:
              input.type === 'open' ? (input.followUpDays ?? null) : null,
            followUpOnNeededBy:
              input.type === 'open' ? !!input.followUpOnNeededBy : false,
            winProbability:
              input.winProbability ?? this.defaultProbability(input.type),
          },
        ],
        position,
      );
      return row;
    });

    await this.audit(user, ip, {
      action: 'create',
      entity: 'pipeline_stage',
      entityId: created.id,
      details: `Added the stage ${created.name}`,
      changes: { companyId: actor.companyId, stage: created },
    });
    return this.listStages(actor.companyId, pipeline.id);
  }

  async updateStage(
    actor: DealActor,
    stageId: string,
    input: UpdateStageInput,
    user?: User,
    ip?: string,
  ) {
    const before = await this.getStage(actor, stageId);
    this.assertStageNumbers(input);
    const name =
      input.name !== undefined ? this.cleanName(input.name, 'stage') : null;
    const type = input.type ?? before.type;

    const stages = await this.listStages(actor.companyId, before.pipelineId);
    if (name) this.assertNameFree(stages, name, stageId);

    if (input.type && input.type !== before.type) {
      const current = stages.find((s) => s.id === stageId);
      // Turning a stage full of open deals into Won would mark them all
      // won with no won date and no follow-ups closed.
      if (current && current.dealCount > 0) {
        throw new BadRequestException(
          "Move this stage's deals out before changing what kind of stage it is",
        );
      }
      this.assertKeepsRequiredTypes(stages, before.type, stageId);
    }

    // An event can bring a deal into an open stage or win it (an order
    // fulfilled), but can't say why one is on hold or lost.
    if (input.trigger && type !== 'open' && type !== 'won') {
      throw new BadRequestException(
        'Only an open or won stage can move deals in by itself',
      );
    }

    const [updated] = await this.db
      .update(pipelineStages)
      .set({
        ...(name ? { name } : {}),
        ...(input.type ? { type: input.type } : {}),
        ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
        // Days only mean something on an open stage: on hold takes them
        // from the reason, and closed stages need no follow-up.
        ...(input.followUpDays !== undefined || input.type
          ? {
              followUpDays:
                type === 'open'
                  ? input.followUpDays !== undefined
                    ? input.followUpDays
                    : before.followUpDays
                  : null,
            }
          : {}),
        ...(input.followUpOnNeededBy !== undefined || input.type
          ? {
              followUpOnNeededBy:
                type === 'open'
                  ? (input.followUpOnNeededBy ?? before.followUpOnNeededBy)
                  : false,
            }
          : {}),
        ...(input.winProbability !== undefined
          ? { winProbability: input.winProbability }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(pipelineStages.id, stageId))
      .returning()
      .execute();

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline_stage',
      entityId: stageId,
      details: `Updated the stage ${updated.name}`,
      changes: { companyId: actor.companyId, before, after: updated },
    });
    return this.listStages(actor.companyId, before.pipelineId);
  }

  async reorderStages(
    actor: DealActor,
    pipelineId: string,
    stageIds: string[],
    user?: User,
    ip?: string,
  ) {
    const pipeline = await this.getPipelineRow(actor, pipelineId);

    await this.db.transaction(async (tx) => {
      const stages = await this.listStages(actor.companyId, pipeline.id, tx);
      this.assertWholeList(
        stages.map((s) => s.id),
        stageIds,
      );
      for (const [position, id] of stageIds.entries()) {
        await tx
          .update(pipelineStages)
          .set({ position, updatedAt: new Date() })
          .where(eq(pipelineStages.id, id))
          .execute();
      }
    });

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline',
      entityId: pipeline.id,
      details: `Reordered the stages of ${pipeline.name}`,
      changes: { companyId: actor.companyId, pipelineId, stageIds },
    });
    return this.listStages(actor.companyId, pipeline.id);
  }

  /**
   * Takes a stage off the board. A stage that holds deals needs somewhere
   * for them first (`moveDealsTo`); they move there keeping their
   * follow-ups, since tidying the stages isn't a sales step. Archived, so
   * it can be restored.
   */
  async archiveStage(
    actor: DealActor,
    stageId: string,
    options: { moveDealsTo?: string | null } = {},
    user?: User,
    ip?: string,
  ) {
    const stage = await this.getStage(actor, stageId);

    const moved = await this.db.transaction(async (tx) => {
      await this.lockStore(tx, stage.storeId);
      const stages = await this.listStages(
        actor.companyId,
        stage.pipelineId,
        tx,
      );
      const current = stages.find((s) => s.id === stageId);
      if (!current) throw new NotFoundException('Stage not found');
      this.assertKeepsRequiredTypes(stages, stage.type, stageId);

      let n = 0;
      if (current.dealCount > 0) {
        if (!options.moveDealsTo) {
          throw new BadRequestException(
            `Move the ${current.dealCount} ${current.dealCount === 1 ? 'deal' : 'deals'} in ${stage.name} to another stage first`,
          );
        }
        const target = stages.find(
          (s) => s.id === options.moveDealsTo && s.id !== stageId,
        );
        if (!target) {
          throw new BadRequestException('Pick another stage in this pipeline');
        }
        this.assertRehomeAllowed(current, target);
        n = await this.rehomeDeals(tx, actor, current, target);
      }
      await this.archiveStageRow(tx, actor, stageId);
      return n;
    });

    await this.audit(user, ip, {
      action: 'delete',
      entity: 'pipeline_stage',
      entityId: stageId,
      details: moved
        ? `Removed the stage ${stage.name}, moving its ${moved} deals`
        : `Removed the stage ${stage.name}`,
      changes: { companyId: actor.companyId, stage, ...options },
    });
    return this.listStages(actor.companyId, stage.pipelineId);
  }

  /** Puts a removed stage back where it was, empty. */
  async restoreStage(
    actor: DealActor,
    stageId: string,
    user?: User,
    ip?: string,
  ) {
    const [stage] = await this.db
      .select()
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.id, stageId),
          eq(pipelineStages.companyId, actor.companyId),
          isNotNull(pipelineStages.archivedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!stage) throw new NotFoundException('Stage not found');
    const pipeline = await this.getPipelineRow(actor, stage.pipelineId);

    await this.db.transaction(async (tx) => {
      const stages = await this.listStages(actor.companyId, pipeline.id, tx);
      if (
        stages.some((s) => s.name.toLowerCase() === stage.name.toLowerCase())
      ) {
        throw new BadRequestException(
          `There's already a stage called ${stage.name}. Rename one of them first.`,
        );
      }
      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} + 1` })
        .where(
          and(
            eq(pipelineStages.pipelineId, pipeline.id),
            isNull(pipelineStages.archivedAt),
            gte(pipelineStages.position, stage.position),
          ),
        )
        .execute();
      await tx
        .update(pipelineStages)
        .set({
          archivedAt: null,
          archivedByUserId: null,
          // One live stage per trigger: a stage that took over this one's
          // keeps it.
          ...(stage.trigger && stages.some((s) => s.trigger === stage.trigger)
            ? { trigger: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(pipelineStages.id, stage.id))
        .execute();
    });

    await this.audit(user, ip, {
      action: 'update',
      entity: 'pipeline_stage',
      entityId: stage.id,
      details: `Restored the stage ${stage.name}`,
      changes: { companyId: actor.companyId, stageId: stage.id },
    });
    return this.listStages(actor.companyId, pipeline.id);
  }

  /** A live stage in a store this person works in, or 404. */
  async getStage(actor: DealActor, stageId: string, tx: TxOrDb = this.db) {
    const [stage] = await tx
      .select()
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.id, stageId),
          eq(pipelineStages.companyId, actor.companyId),
          isNull(pipelineStages.archivedAt),
        ),
      )
      .limit(1)
      .execute();

    if (!stage) throw new NotFoundException('Stage not found');
    await this.access.assertStoreAccess(actor, stage.storeId);
    return stage as typeof pipelineStages.$inferSelect;
  }

  // ---------------- Helpers ----------------

  /** A live pipeline in a store this person works in, or 404. */
  private async getPipelineRow(
    actor: DealActor,
    pipelineId: string,
  ): Promise<PipelineRow> {
    const [row] = await this.db
      .select({
        id: pipelines.id,
        storeId: pipelines.storeId,
        name: pipelines.name,
        templateKey: pipelines.templateKey,
        position: pipelines.position,
      })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.id, pipelineId),
          eq(pipelines.companyId, actor.companyId),
          isNull(pipelines.archivedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!row) throw new NotFoundException('Pipeline not found');
    await this.access.assertStoreAccess(actor, row.storeId);
    return row;
  }

  private livePipelines(tx: TxOrDb, companyId: string, storeId: string) {
    return tx
      .select({
        id: pipelines.id,
        storeId: pipelines.storeId,
        name: pipelines.name,
        templateKey: pipelines.templateKey,
        position: pipelines.position,
      })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.companyId, companyId),
          eq(pipelines.storeId, storeId),
          isNull(pipelines.archivedAt),
        ),
      )
      .orderBy(asc(pipelines.position))
      .execute() as Promise<PipelineRow[]>;
  }

  private async insertPipeline(
    tx: TxOrDb,
    companyId: string,
    storeId: string,
    p: {
      name: string;
      templateKey: string;
      position: number;
      stages: TemplateStage[];
      websiteLeads?: boolean;
    },
  ) {
    const [row] = await tx
      .insert(pipelines)
      .values({
        companyId,
        storeId,
        name: p.name,
        templateKey: p.templateKey,
        position: p.position,
        websiteLeads: p.websiteLeads ?? false,
      })
      .returning({ id: pipelines.id })
      .execute();
    await this.insertStages(tx, companyId, storeId, row.id, p.stages, 0);
    return row as { id: string };
  }

  private insertStages(
    tx: TxOrDb,
    companyId: string,
    storeId: string,
    pipelineId: string,
    stages: TemplateStage[],
    firstPosition: number,
  ) {
    return tx
      .insert(pipelineStages)
      .values(
        stages.map((s, i) => ({
          companyId,
          storeId,
          pipelineId,
          name: s.name,
          position: firstPosition + i,
          type: s.type,
          trigger: s.trigger ?? null,
          followUpDays: s.followUpDays,
          followUpOnNeededBy: s.followUpOnNeededBy ?? false,
          winProbability: s.winProbability,
          afterWonFollowUps: s.afterWonFollowUps ?? [],
        })),
      )
      .returning()
      .execute() as Promise<(typeof pipelineStages.$inferSelect)[]>;
  }

  private async archiveStageRow(tx: TxOrDb, actor: DealActor, id: string) {
    await tx
      .update(pipelineStages)
      .set({
        archivedAt: new Date(),
        archivedByUserId: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(pipelineStages.id, id))
      .execute();
  }

  /**
   * Where a removed stage's deals can go: a stage of the same kind, or an
   * open one for a deal that was open or on hold. Never into on hold (it
   * needs a reason per deal), won or lost from a live stage.
   */
  private assertRehomeAllowed(
    from: { name: string; type: PipelineStageType },
    to: { name: string; type: PipelineStageType },
  ) {
    const ok =
      from.type === to.type ||
      (LIVE_TYPES.includes(from.type) && to.type === 'open');
    if (!ok) {
      throw new BadRequestException(
        `${from.name}'s deals can't go to ${to.name}: pick a stage of the same kind`,
      );
    }
  }

  /**
   * Moves every live deal of one stage to another of the same pipeline,
   * leaving their follow-ups and dates alone, with a line on each deal's
   * timeline. Not undoable on its own: the stage's restore is the undo.
   */
  private async rehomeDeals(
    tx: TxOrDb,
    actor: DealActor,
    from: { id: string; name: string; type: PipelineStageType },
    to: { id: string; name: string; type: PipelineStageType },
  ) {
    const now = new Date();
    const moved = await tx
      .update(deals)
      .set({
        stageId: to.id,
        // A deal leaving on hold for an open stage isn't on hold any more.
        ...(from.type === 'on_hold' && to.type !== 'on_hold'
          ? { onHoldReason: null }
          : {}),
        version: sql`${deals.version} + 1`,
        updatedAt: now,
      })
      .where(and(eq(deals.stageId, from.id), isNull(deals.archivedAt)))
      .returning({ id: deals.id, companyId: deals.companyId })
      .execute();

    if (moved.length) {
      await tx
        .insert(dealActivities)
        .values(
          moved.map((d: { id: string; companyId: string }) => ({
            companyId: d.companyId,
            dealId: d.id,
            type: 'stage_change' as const,
            occurredAt: now,
            createdByUserId: actor.id,
            meta: {
              fromStageId: from.id,
              fromStageName: from.name,
              toStageId: to.id,
              toStageName: to.name,
              toStageType: to.type,
              reason: 'stage_removed',
            },
          })),
        )
        .execute();
    }
    return moved.length;
  }

  private async lockStore(tx: TxOrDb, storeId: string) {
    await tx.execute(
      sql`SELECT ${stores.id} FROM ${stores} WHERE ${stores.id} = ${storeId} FOR UPDATE`,
    );
  }

  private async assertStoreInCompany(companyId: string, storeId: string) {
    const [store] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(and(eq(stores.id, storeId), eq(stores.companyId, companyId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
  }

  private assertWholeList(known: string[], sent: string[]) {
    const knownSet = new Set(known);
    const sentSet = new Set(sent);
    // The whole list or nothing: a partial order from a stale screen
    // would leave two sharing a position.
    if (
      sentSet.size !== sent.length ||
      sentSet.size !== knownSet.size ||
      sent.some((id) => !knownSet.has(id))
    ) {
      throw new BadRequestException(
        'This changed since the page loaded. Refresh and try again.',
      );
    }
  }

  private cleanName(raw: string, what: 'stage' | 'pipeline') {
    const name = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (!name) throw new BadRequestException(`Give the ${what} a name`);
    if (name.length > 60) {
      throw new BadRequestException(
        `Keep the ${what} name under 60 characters`,
      );
    }
    return name;
  }

  private assertNameFree(stages: StageRow[], name: string, exceptId?: string) {
    const taken = stages.some(
      (s) => s.id !== exceptId && s.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new BadRequestException(`There's already a stage called ${name}`);
    }
  }

  private assertPipelineNameFree(
    list: PipelineRow[],
    name: string,
    exceptId?: string,
  ) {
    const taken = list.some(
      (p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new BadRequestException(
        `There's already a pipeline called ${name}`,
      );
    }
  }

  private assertStageNumbers(input: {
    followUpDays?: number | null;
    winProbability?: number;
  }) {
    const days = input.followUpDays;
    if (days !== undefined && days !== null && (days < 0 || days > 365)) {
      throw new BadRequestException('Follow-up days must be between 0 and 365');
    }
    const p = input.winProbability;
    if (p !== undefined && (p < 0 || p > 100)) {
      throw new BadRequestException('Win chance must be between 0 and 100');
    }
  }

  private assertKeepsRequiredTypes(
    stages: StageRow[],
    type: PipelineStageType,
    leavingId: string,
  ) {
    if (!REQUIRED_TYPES.includes(type)) return;
    const others = stages.filter((s) => s.id !== leavingId && s.type === type);
    if (!others.length) {
      throw new BadRequestException(
        `The pipeline needs at least one ${type} stage`,
      );
    }
  }

  private defaultProbability(type: PipelineStageType) {
    return { open: 50, on_hold: 20, won: 100, lost: 0 }[type];
  }

  private async audit(
    user: User | undefined,
    ip: string | undefined,
    entry: {
      action: 'create' | 'update' | 'delete';
      entity: string;
      entityId: string;
      details: string;
      changes: Record<string, unknown>;
    },
  ) {
    if (!user || !ip) return;
    await this.auditService.logAction({
      ...entry,
      userId: user.id,
      ipAddress: ip,
    });
  }
}
