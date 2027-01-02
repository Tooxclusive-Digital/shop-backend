import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * Things that happened, announced after the code that made them happen has
 * committed — so a listener reads the new state, and a listener that fails
 * can never roll back a quote being sent or a payment being recorded.
 *
 * Payloads carry ids, not snapshots: a listener re-reads what it needs, so a
 * late or repeated event still acts on the current row. Listeners must be
 * idempotent for the same reason.
 */
export type DomainEventPayloads = {
  /** A storefront in quote mode received a quote request. */
  'quote.requested': { companyId: string; storeId: string; quoteId: string };
  /** A quote went to the customer (today: emailed from the admin). */
  'quote.sent': {
    companyId: string;
    storeId: string;
    quoteId: string;
    channel: 'email';
  };
  /** An order was fulfilled: marked so, or its dispatch confirmed. */
  'order.fulfilled': { companyId: string; storeId: string; orderId: string };
  /**
   * Something that can change whether an order needs delivery: the
   * dispatch request cancelled, the order marked paid, sold at the till,
   * cancelled or refunded, its delivery method changed
   * (docs/deliveries/plan.md).
   */
  'order.changed': {
    companyId: string;
    orderId: string;
    actorId?: string | null;
  };
  /** Sent for dispatch: the warehouse is asked to pack it. */
  'order.dispatch_requested': {
    companyId: string;
    orderId: string;
    actorId?: string | null;
  };
  /** A quote became an order. */
  'quote.converted': {
    companyId: string;
    storeId: string;
    quoteId: string;
    orderId: string;
  };
  /**
   * A payment succeeded — on an order, an invoice, or both. Fired once per
   * payment by the paths that confirm one on their own transaction: payments
   * recorded on an order or invoice (the till's included), Paystack, card
   * checkout, bank transfers and Zoho. Payments recorded inside a larger
   * transaction (bookings) don't fire it yet.
   */
  'payment.succeeded': {
    companyId: string;
    paymentId: string;
    orderId: string | null;
    invoiceId: string | null;
  };
  /** The agent passed a chat to the team: it waits in "Needs you". */
  'chat.handed_over': {
    companyId: string;
    storeId: string;
    conversationId: string;
  };
  /** A reply was written on a channel we send to (Instagram). */
  'chat.message_out': {
    companyId: string;
    conversationId: string;
    messageId: string;
  };
  /** A customer wrote in a chat someone on the team has taken. */
  'chat.customer_replied': {
    companyId: string;
    storeId: string;
    conversationId: string;
    userId: string;
  };
};

export type DomainEventName = keyof DomainEventPayloads;

@Injectable()
export class DomainEvents {
  private readonly logger = new Logger(DomainEvents.name);

  constructor(private readonly emitter: EventEmitter2) {}

  /**
   * Fire and forget. Call it only after the transaction that caused the
   * event has committed. Never throws: a broken listener is logged, and the
   * caller's work stands.
   */
  emit<K extends DomainEventName>(name: K, payload: DomainEventPayloads[K]) {
    try {
      this.emitter.emit(name, payload);
    } catch (error) {
      this.logger.error(`Listener for ${name} failed`, error as Error);
    }
  }
}
