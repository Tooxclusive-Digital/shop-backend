import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  deals,
  pipelineSettings,
  pipelineStages,
  stores,
} from 'src/infrastructure/drizzle/schema';
import type { PipelineStageType } from 'src/infrastructure/drizzle/schema/enum.schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import {
  findTemplate,
  PIPELINE_TEMPLATES,
  suggestedTemplateKey,
} from './pipeline-templates';
import { CreateStageInput, UpdateStageInput } from './inputs';

export type StageRow = {
  id: string;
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

// A pipeline can't work without somewhere for a deal to be in progress,
// won or lost, so the last stage of each kind can't be archived.
const REQUIRED_TYPES: PipelineStageType[] = ['open', 'won', 'lost'];

@Injectable()
export class PipelineService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly auditService: AuditLogService,
  ) {}

  /**
   * The store's pipeline, or what the picker needs to set one up.
   */
  async getPipeline(actor: DealActor, storeId: string) {
    await this.access.assertStoreAccess(actor, storeId);

    const [settings] = await this.db
      .select({ templateKey: pipelineSettings.templateKey })
      .from(pipelineSettings)
      .where(
        and(
          eq(pipelineSettings.companyId, actor.companyId),
          eq(pipelineSettings.storeId, storeId),
        ),
      )
      .limit(1)
      .execute();

    if (settings) {
      return {
        storeId,
        isSetUp: true as const,
        templateKey: settings.templateKey,
        stages: await this.listStages(actor.companyId, storeId),
      };
    }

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
      stages: [] as StageRow[],
    };
  }

  /** Live stages in board order, with how many live deals each holds. */
  async listStages(
    companyId: string,
    storeId: string,
    tx: TxOrDb = this.db,
  ): Promise<StageRow[]> {
    const rows = await tx
      .select({
        id: pipelineStages.id,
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
          eq(pipelineStages.storeId, storeId),
          isNull(pipelineStages.archivedAt),
        ),
      )
      .orderBy(asc(pipelineStages.position))
      .execute();

    return rows.map((r) => ({ ...r, dealCount: Number(r.dealCount) }));
  }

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

    await this.db.transaction(async (tx) => {
      // The unique index on store_id is the real guard: two people opening
      // the picker at once both get here, and only one row survives.
      const [created] = await tx
        .insert(pipelineSettings)
        .values({ companyId: actor.companyId, storeId, templateKey })
        .onConflictDoNothing()
        .returning({ id: pipelineSettings.id })
        .execute();

      if (!created) {
        throw new ConflictException('This store already has a pipeline');
      }

      await tx
        .insert(pipelineStages)
        .values(
          template.stages.map((s, position) => ({
            companyId: actor.companyId,
            storeId,
            name: s.name,
            position,
            type: s.type,
            trigger: s.trigger ?? null,
            followUpDays: s.followUpDays,
            followUpOnNeededBy: s.followUpOnNeededBy ?? false,
            winProbability: s.winProbability,
            afterWonFollowUps: s.afterWonFollowUps ?? [],
          })),
        )
        .execute();
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'pipeline',
        entityId: storeId,
        userId: user.id,
        ipAddress: ip,
        details: `Set up the pipeline from the ${template.name} template`,
        changes: { companyId: actor.companyId, storeId, templateKey },
      });
    }

    return this.getPipeline(actor, storeId);
  }

  async createStage(
    actor: DealActor,
    input: CreateStageInput,
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, input.storeId);
    const name = this.cleanName(input.name);
    this.assertStageNumbers(input);

    const created = await this.db.transaction(async (tx) => {
      const stages = await this.listStages(actor.companyId, input.storeId, tx);
      if (!stages.length) {
        throw new BadRequestException('Set up the pipeline first');
      }
      this.assertNameFree(stages, name);

      // A new open stage goes after the last open one, so it lands
      // inside the flow rather than after Won and Lost.
      const lastOpen = [...stages].reverse().find((s) => s.type === 'open');
      const position =
        input.type === 'open' && lastOpen
          ? lastOpen.position + 1
          : stages[stages.length - 1].position + 1;

      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} + 1` })
        .where(
          and(
            eq(pipelineStages.storeId, input.storeId),
            sql`${pipelineStages.position} >= ${position}`,
          ),
        )
        .execute();

      const [row] = await tx
        .insert(pipelineStages)
        .values({
          companyId: actor.companyId,
          storeId: input.storeId,
          name,
          position,
          type: input.type,
          followUpDays:
            input.type === 'open' ? (input.followUpDays ?? null) : null,
          followUpOnNeededBy:
            input.type === 'open' ? !!input.followUpOnNeededBy : false,
          winProbability:
            input.winProbability ?? this.defaultProbability(input.type),
        })
        .returning()
        .execute();
      return row;
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'pipeline_stage',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: `Added the stage ${created.name}`,
        changes: { companyId: actor.companyId, stage: created },
      });
    }

    return this.listStages(actor.companyId, input.storeId);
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
    const name = input.name !== undefined ? this.cleanName(input.name) : null;
    const type = input.type ?? before.type;

    const stages = await this.listStages(actor.companyId, before.storeId);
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

    if (input.trigger && type !== 'open') {
      throw new BadRequestException('Only an open stage can move deals in');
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

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'pipeline_stage',
        entityId: stageId,
        userId: user.id,
        ipAddress: ip,
        details: `Updated the stage ${updated.name}`,
        changes: { companyId: actor.companyId, before, after: updated },
      });
    }

    return this.listStages(actor.companyId, before.storeId);
  }

  async reorderStages(
    actor: DealActor,
    storeId: string,
    stageIds: string[],
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, storeId);

    await this.db.transaction(async (tx) => {
      const stages = await this.listStages(actor.companyId, storeId, tx);
      const known = new Set(stages.map((s) => s.id));
      const sent = new Set(stageIds);
      // The whole list or nothing: a partial order from a stale screen
      // would leave two stages sharing a position.
      if (
        sent.size !== stageIds.length ||
        sent.size !== known.size ||
        stageIds.some((id) => !known.has(id))
      ) {
        throw new BadRequestException(
          'The stages changed since this page loaded. Refresh and try again.',
        );
      }

      for (const [position, id] of stageIds.entries()) {
        await tx
          .update(pipelineStages)
          .set({ position, updatedAt: new Date() })
          .where(eq(pipelineStages.id, id))
          .execute();
      }
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'pipeline',
        entityId: storeId,
        userId: user.id,
        ipAddress: ip,
        details: 'Reordered the pipeline stages',
        changes: { companyId: actor.companyId, storeId, stageIds },
      });
    }

    return this.listStages(actor.companyId, storeId);
  }

  async archiveStage(
    actor: DealActor,
    stageId: string,
    user?: User,
    ip?: string,
  ) {
    const stage = await this.getStage(actor, stageId);
    const stages = await this.listStages(actor.companyId, stage.storeId);
    const current = stages.find((s) => s.id === stageId);

    if (current && current.dealCount > 0) {
      throw new BadRequestException(
        `Move the ${current.dealCount} ${current.dealCount === 1 ? 'deal' : 'deals'} in ${stage.name} to another stage first`,
      );
    }
    this.assertKeepsRequiredTypes(stages, stage.type, stageId);

    await this.db
      .update(pipelineStages)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(eq(pipelineStages.id, stageId))
      .execute();

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'pipeline_stage',
        entityId: stageId,
        userId: user.id,
        ipAddress: ip,
        details: `Archived the stage ${stage.name}`,
        changes: { companyId: actor.companyId, stage },
      });
    }

    return this.listStages(actor.companyId, stage.storeId);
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

  private async assertStoreInCompany(companyId: string, storeId: string) {
    const [store] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(and(eq(stores.id, storeId), eq(stores.companyId, companyId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
  }

  private cleanName(raw: string) {
    const name = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (!name) throw new BadRequestException('Give the stage a name');
    if (name.length > 60) {
      throw new BadRequestException('Keep the stage name under 60 characters');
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
      const label = { open: 'open', won: 'won', lost: 'lost' }[
        type as 'open' | 'won' | 'lost'
      ];
      throw new BadRequestException(
        `The pipeline needs at least one ${label} stage`,
      );
    }
  }

  private defaultProbability(type: PipelineStageType) {
    return { open: 50, on_hold: 20, won: 100, lost: 0 }[type];
  }
}
