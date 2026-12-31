import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { automationRules } from 'src/infrastructure/drizzle/schema';
import {
  RULE_KEYS,
  resolveSetting,
  type RuleConfig,
  type RuleKey,
  type RuleMode,
  type RuleSetting,
} from './automation-rules';

/**
 * How each store has set its automations. On its own, away from the rest
 * of them, so the pipeline can ask whether to move a deal or tick off a
 * follow-up without depending on what sends the messages.
 */
@Injectable()
export class AutomationSettingsService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async all(storeId: string): Promise<Record<RuleKey, RuleSetting>> {
    const rows = await this.db
      .select({
        rule: automationRules.rule,
        mode: automationRules.mode,
        config: automationRules.config,
      })
      .from(automationRules)
      .where(eq(automationRules.storeId, storeId))
      .execute();
    const stored = new Map(rows.map((r) => [r.rule, r]));
    return Object.fromEntries(
      RULE_KEYS.map((key) => [key, resolveSetting(key, stored.get(key))]),
    ) as Record<RuleKey, RuleSetting>;
  }

  // `tx` is untyped, as elsewhere: a transaction or the pool.
  async get(
    storeId: string,
    rule: RuleKey,
    tx: any = this.db,
  ): Promise<RuleSetting> {
    const [row] = await tx
      .select({ mode: automationRules.mode, config: automationRules.config })
      .from(automationRules)
      .where(
        and(
          eq(automationRules.storeId, storeId),
          eq(automationRules.rule, rule),
        ),
      )
      .limit(1)
      .execute();
    return resolveSetting(rule, row);
  }

  /** Every store with this automation doing things by itself. */
  async storesOn(rule: RuleKey) {
    return this.db
      .select({
        companyId: automationRules.companyId,
        storeId: automationRules.storeId,
        mode: automationRules.mode,
        config: automationRules.config,
        updatedByUserId: automationRules.updatedByUserId,
      })
      .from(automationRules)
      .where(
        and(eq(automationRules.rule, rule), eq(automationRules.mode, 'auto')),
      )
      .execute();
  }

  async save(params: {
    companyId: string;
    storeId: string;
    rule: RuleKey;
    userId: string;
    mode?: RuleMode;
    config?: RuleConfig;
  }): Promise<RuleSetting> {
    const current = await this.get(params.storeId, params.rule);
    const next = resolveSetting(params.rule, {
      mode: params.mode ?? current.mode,
      config: { ...current.config, ...(params.config ?? {}) },
    });
    await this.db
      .insert(automationRules)
      .values({
        companyId: params.companyId,
        storeId: params.storeId,
        rule: params.rule,
        mode: next.mode,
        config: next.config,
        updatedByUserId: params.userId,
      })
      .onConflictDoUpdate({
        target: [automationRules.storeId, automationRules.rule],
        set: {
          mode: next.mode,
          config: next.config,
          updatedByUserId: params.userId,
          updatedAt: sql`now()`,
        },
      })
      .execute();
    return next;
  }
}
