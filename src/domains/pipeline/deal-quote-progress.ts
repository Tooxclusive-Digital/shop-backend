import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import {
  invoices,
  orders,
  payments,
  pipelineStages,
} from 'src/infrastructure/drizzle/schema';
import type {
  PipelineStageTrigger,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';
import type { TxOrDb } from './deal-access.service';

/**
 * How far an existing quote has already got, as the events that would
 * have moved its deal had it been on one: sent, turned into an order,
 * first payment, invoice paid, order fulfilled. Each carries the same
 * source id and details DealTriggers uses, so the event arriving later
 * for the same thing moves nothing twice.
 */
export type QuoteProgress = {
  trigger: PipelineStageTrigger;
  sourceId: string;
  source: Record<string, unknown>;
};

export async function quoteProgress(
  tx: TxOrDb,
  companyId: string,
  q: {
    id: string;
    quoteNumber: string | null;
    sentAt: Date | null;
    convertedOrderId: string | null;
    convertedInvoiceId: string | null;
  },
): Promise<QuoteProgress[]> {
  const out: QuoteProgress[] = [];
  const quote = { quoteId: q.id, quoteNumber: q.quoteNumber };
  const converted = !!(q.convertedOrderId || q.convertedInvoiceId);

  if (q.sentAt || converted) {
    out.push({ trigger: 'quote_sent', sourceId: q.id, source: quote });
  }
  if (!converted) return out;
  out.push({
    trigger: 'quote_converted',
    sourceId: q.id,
    source: { ...quote, orderId: q.convertedOrderId },
  });

  // The invoices it became: the one it converted to, or its order's.
  const invoiceRows = (await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      type: invoices.type,
      status: invoices.status,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, companyId),
        or(
          q.convertedInvoiceId
            ? eq(invoices.id, q.convertedInvoiceId)
            : undefined,
          q.convertedOrderId
            ? and(
                eq(invoices.orderId, q.convertedOrderId),
                eq(invoices.type, 'invoice'),
              )
            : undefined,
        ),
      ),
    )
    .execute()) as {
    id: string;
    number: string | null;
    type: string;
    status: string;
  }[];

  const invoiceIds = invoiceRows.map((i) => i.id);
  const [first] = (await tx
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.companyId, companyId),
        eq(payments.status, 'succeeded'),
        or(
          q.convertedOrderId
            ? eq(payments.orderId, q.convertedOrderId)
            : undefined,
          invoiceIds.length
            ? inArray(payments.invoiceId, invoiceIds)
            : undefined,
        ),
      ),
    )
    .orderBy(asc(payments.createdAt))
    .limit(1)
    .execute()) as { id: string }[];
  if (first) {
    out.push({
      trigger: 'deposit_paid',
      sourceId: first.id,
      source: { paymentId: first.id },
    });
  }

  const paid = invoiceRows.find(
    (i) => i.type === 'invoice' && i.status === 'paid',
  );
  if (paid) {
    out.push({
      trigger: 'invoice_paid',
      sourceId: paid.id,
      source: { invoiceId: paid.id, invoiceNumber: paid.number },
    });
  }

  if (q.convertedOrderId) {
    const [order] = (await tx
      .select({ status: orders.status, orderNumber: orders.orderNumber })
      .from(orders)
      .where(
        and(eq(orders.companyId, companyId), eq(orders.id, q.convertedOrderId)),
      )
      .limit(1)
      .execute()) as { status: string; orderNumber: string | null }[];
    if (order?.status === 'fulfilled') {
      out.push({
        trigger: 'order_fulfilled',
        sourceId: q.convertedOrderId,
        source: {
          orderId: q.convertedOrderId,
          orderNumber: order.orderNumber,
        },
      });
    }
  }
  return out;
}

type Stage = {
  id: string;
  name: string;
  position: number;
  type: PipelineStageType;
  trigger: string | null;
};

/**
 * Where those events would take the deal: the furthest stage carrying
 * one of their triggers, by the same rules DealMovesService.moveByEvent
 * applies (forward only from an open stage; never into on hold or lost;
 * won and lost deals stay put). Null when none of them moves it.
 */
export async function furthestMove(
  tx: TxOrDb,
  deal: { pipelineId: string; stageId: string },
  progress: QuoteProgress[],
): Promise<(QuoteProgress & { stage: Stage }) | null> {
  if (!progress.length) return null;
  const stages = (await tx
    .select({
      id: pipelineStages.id,
      name: pipelineStages.name,
      position: pipelineStages.position,
      type: pipelineStages.type,
      trigger: pipelineStages.trigger,
    })
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.pipelineId, deal.pipelineId),
        isNull(pipelineStages.archivedAt),
      ),
    )
    .orderBy(asc(pipelineStages.position))
    .execute()) as Stage[];

  const current = stages.find((s) => s.id === deal.stageId);
  if (!current || (current.type !== 'open' && current.type !== 'on_hold')) {
    return null;
  }

  let best: (QuoteProgress & { stage: Stage }) | null = null;
  for (const p of progress) {
    // The first stage carrying the trigger, as moveByEvent picks it.
    const target = stages.find((s) => s.trigger === p.trigger);
    if (!target || target.id === current.id) continue;
    if (target.type === 'on_hold' || target.type === 'lost') continue;
    if (current.type === 'open' && target.position <= current.position) {
      continue;
    }
    if (!best || target.position > best.stage.position) {
      best = { ...p, stage: target };
    }
  }
  return best;
}
