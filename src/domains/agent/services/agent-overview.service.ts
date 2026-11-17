import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  agentLogs,
  pickupLocations,
  productChannels,
  products,
  shippingOptions,
} from 'src/infrastructure/drizzle/schema';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { customerPaymentMethodLabel } from 'src/domains/billing/payment/payment-method-label';
import { AgentSettingsService } from './agent-settings.service';

const RECENT = 5;

/**
 * What the agent has done, and what it can see in the store, for its
 * Overview and Train pages. Until it talks to customers (the storefront
 * chat), what it has done is the merchant's own Try chats.
 */
@Injectable()
export class AgentOverviewService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly settings: AgentSettingsService,
    private readonly stores: StoresService,
    private readonly paymentMethods: PaymentMethodsService,
  ) {}

  async overview(companyId: string, storeId: string, days: number) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const scope = and(
      eq(agentLogs.companyId, companyId),
      eq(agentLogs.storeId, storeId),
      gte(agentLogs.createdAt, since),
    );

    const [[totals], badReplies, handovers] = await Promise.all([
      this.db
        .select({
          live: sql<number>`count(*) filter (where ${agentLogs.channel} <> 'try')`,
          tried: sql<number>`count(*) filter (where ${agentLogs.channel} = 'try')`,
          conversations: sql<number>`count(distinct ${agentLogs.conversationId}) filter (where ${agentLogs.channel} = 'try')`,
          good: sql<number>`count(*) filter (where ${agentLogs.rating} = 'good')`,
          bad: sql<number>`count(*) filter (where ${agentLogs.rating} = 'bad')`,
          handovers: sql<number>`count(*) filter (where ${agentLogs.handoverReason} is not null)`,
        })
        .from(agentLogs)
        .where(scope),
      this.db
        .select({
          id: agentLogs.id,
          customerMessage: agentLogs.customerMessage,
          agentReply: agentLogs.agentReply,
          createdAt: agentLogs.createdAt,
        })
        .from(agentLogs)
        .where(and(scope, eq(agentLogs.rating, 'bad')))
        .orderBy(desc(agentLogs.createdAt))
        .limit(RECENT),
      this.db
        .select({
          id: agentLogs.id,
          reason: agentLogs.handoverReason,
          customerMessage: agentLogs.customerMessage,
          channel: agentLogs.channel,
          createdAt: agentLogs.createdAt,
        })
        .from(agentLogs)
        .where(and(scope, isNotNull(agentLogs.handoverReason)))
        .orderBy(desc(agentLogs.createdAt))
        .limit(RECENT),
    ]);

    return {
      days,
      // Customers can't reach the agent yet; this turns true with the
      // storefront chat.
      live: Number(totals?.live ?? 0) > 0,
      tried: {
        messages: Number(totals?.tried ?? 0),
        conversations: Number(totals?.conversations ?? 0),
      },
      rated: {
        good: Number(totals?.good ?? 0),
        bad: Number(totals?.bad ?? 0),
      },
      handovers: Number(totals?.handovers ?? 0),
      badReplies,
      recentHandovers: handovers,
    };
  }

  /**
   * What the agent can answer from, so the merchant sees the gaps: no
   * delivery options means it can't quote a delivery fee.
   */
  async knows(companyId: string, storeId: string) {
    const [[productRow], [deliveryRow], [pickupRow], { url }, methods, agent] =
      await Promise.all([
        this.db
          .select({ n: count() })
          .from(products)
          .where(
            and(
              eq(products.companyId, companyId),
              eq(products.storeId, storeId),
              eq(products.status, 'active'),
              isNull(products.deletedAt),
              sql`exists (select 1 from ${productChannels} pc where pc.product_id = ${products.id} and pc.channel = 'storefront')`,
            ),
          ),
        this.db
          .select({ n: count() })
          .from(shippingOptions)
          .where(
            and(
              eq(shippingOptions.companyId, companyId),
              eq(shippingOptions.storeId, storeId),
              eq(shippingOptions.isActive, true),
            ),
          ),
        this.db
          .select({ n: count() })
          .from(pickupLocations)
          .where(
            and(
              eq(pickupLocations.companyId, companyId),
              eq(pickupLocations.storeId, storeId),
              eq(pickupLocations.isActive, true),
            ),
          ),
        this.stores.getPrimaryStoreUrl(companyId, storeId),
        this.paymentMethods.getCheckoutMethods(companyId, storeId),
        this.settings.get(companyId, storeId),
      ]);

    const list = methods.methods as Array<{
      method: string;
      bankDetails?: unknown;
    }>;
    return {
      website: url ? url.replace(/\/+$/, '') : null,
      products: Number(productRow?.n ?? 0),
      deliveryOptions: Number(deliveryRow?.n ?? 0),
      pickupPoints: Number(pickupRow?.n ?? 0),
      paymentMethods: [
        ...new Set(
          list.map((m) =>
            m.method === 'whatsapp'
              ? 'WhatsApp'
              : customerPaymentMethodLabel(m.method),
          ),
        ),
      ],
      bankDetails: list.some(
        (m) => m.method === 'bank_transfer' && !!m.bankDetails,
      ),
      rules: !!agent?.knowledge.trim(),
    };
  }
}
