import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { agentSettings, stores } from 'src/infrastructure/drizzle/schema';
import {
  AGENT_SELLING_DEFAULTS,
  type AgentChannel,
  type AgentPersona,
  type AgentSelling,
  type AgentSettings,
  type AgentTone,
  type SaveAgentSettingsInput,
} from '../input/agent-settings.type';

/** The sales agent's setup for one store. */
@Injectable()
export class AgentSettingsService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /** The store's agent, or null before the merchant has set one up. */
  async get(companyId: string, storeId: string): Promise<AgentSettings | null> {
    const [row] = await this.db
      .select()
      .from(agentSettings)
      .where(
        and(
          eq(agentSettings.companyId, companyId),
          eq(agentSettings.storeId, storeId),
        ),
      )
      .limit(1);
    return row ? toSettings(row) : null;
  }

  async save(
    companyId: string,
    storeId: string,
    input: SaveAgentSettingsInput,
  ): Promise<AgentSettings> {
    // The row is keyed on the store alone, so a store from another company
    // must be refused here rather than saved under this company.
    const [store] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(
        and(
          eq(stores.id, storeId),
          eq(stores.companyId, companyId),
          isNull(stores.deletedAt),
        ),
      )
      .limit(1);
    if (!store) throw new NotFoundException('Store not found');

    const values = {
      name: input.name.trim(),
      persona: input.persona,
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      ...(input.tone !== undefined ? { tone: input.tone } : {}),
      ...(input.voice !== undefined ? { voice: input.voice.trim() } : {}),
      ...(input.greeting !== undefined
        ? { greeting: input.greeting?.trim() || null }
        : {}),
      ...(input.ownerReference !== undefined
        ? { ownerReference: input.ownerReference.trim() || 'the team' }
        : {}),
      ...(input.paused !== undefined ? { paused: input.paused } : {}),
      ...(input.channels !== undefined
        ? { channels: [...new Set(input.channels)] }
        : {}),
      ...(input.selling !== undefined
        ? { selling: sellingOf(input.selling) }
        : {}),
      ...(input.knowledge !== undefined
        ? { knowledge: input.knowledge.trim() }
        : {}),
      ...(input.dailyCreditLimit !== undefined
        ? { dailyCreditLimit: input.dailyCreditLimit }
        : {}),
    };

    const [row] = await this.db
      .insert(agentSettings)
      .values({ companyId, storeId, ...values })
      .onConflictDoUpdate({
        target: agentSettings.storeId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    return toSettings(row);
  }
}

function toSettings(row: typeof agentSettings.$inferSelect): AgentSettings {
  return {
    name: row.name,
    persona: row.persona as AgentPersona,
    avatarUrl: row.avatarUrl,
    tone: row.tone as AgentTone,
    voice: row.voice,
    greeting: row.greeting,
    ownerReference: row.ownerReference,
    channels: (row.channels ?? []) as AgentChannel[],
    paused: row.paused,
    selling: sellingOf(row.selling),
    knowledge: row.knowledge,
    dailyCreditLimit: row.dailyCreditLimit,
    updatedAt: row.updatedAt,
  };
}

/** The switches with their defaults filled in, and nothing else. */
function sellingOf(stored: unknown): AgentSelling {
  const given = (stored ?? {}) as Partial<AgentSelling>;
  const out = { ...AGENT_SELLING_DEFAULTS };
  for (const key of Object.keys(out) as Array<keyof AgentSelling>) {
    const value = given[key];
    if (typeof value === typeof out[key]) {
      (out as Record<string, unknown>)[key] = value;
    }
  }
  out.negotiateFloorPercent = Math.min(
    Math.max(Math.round(out.negotiateFloorPercent), 1),
    50,
  );
  return out;
}
