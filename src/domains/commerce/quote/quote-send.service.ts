import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  quoteRequestItems,
  quoteRequests,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import { QuoteSentNotificationService } from 'src/domains/notification/email/services/quote-sent.service';
import { loadCustomerBillTo } from 'src/domains/billing/invoice/load-customer-bill-to';
import { User } from 'src/domains/iam/types/user.type';
import {
  formatQuoteAmount,
  quoteBillTo,
  QuotePdfService,
} from './quote-pdf.service';

export type SendQuoteInput = {
  /** Overrides the Bill To email for this send only. */
  toEmail?: string | null;
  /** A note shown above the quote in the email. */
  message?: string | null;
};

/**
 * Emails a quote to its customer: the same PDF the admin downloads, attached
 * and linked, with an optional note. Records when it went out, which is
 * what "quote sent" means everywhere else (follow-ups move on it).
 */
@Injectable()
export class QuoteSendService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly quotePdf: QuotePdfService,
    private readonly email: QuoteSentNotificationService,
    private readonly events: DomainEvents,
  ) {}

  async sendToCustomer(
    companyId: string,
    quoteId: string,
    input: SendQuoteInput,
    actor: User,
    ip?: string,
  ) {
    const [quote] = await this.db
      .select({
        id: quoteRequests.id,
        storeId: quoteRequests.storeId,
        quoteNumber: quoteRequests.quoteNumber,
        status: quoteRequests.status,
        customerId: quoteRequests.customerId,
        customerName: quoteRequests.customerName,
        customerEmail: quoteRequests.customerEmail,
        currency: quoteRequests.currency,
        totalMinor: quoteRequests.totalMinor,
        expiresAt: quoteRequests.expiresAt,
      })
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.id, quoteId),
          isNull(quoteRequests.deletedAt),
        ),
      )
      .limit(1)
      .execute();

    if (!quote) throw new NotFoundException('Quote not found');
    if (quote.status === 'archived') {
      throw new BadRequestException('An archived quote cannot be sent.');
    }

    const [{ items }] = await this.db
      .select({ items: count() })
      .from(quoteRequestItems)
      .where(
        and(
          eq(quoteRequestItems.quoteRequestId, quoteId),
          isNull(quoteRequestItems.deletedAt),
        ),
      )
      .execute();
    if (Number(items) === 0) {
      throw new BadRequestException(
        'Add at least one item before sending the quote.',
      );
    }

    // The same Bill To the PDF prints, so the email goes where the quote
    // says it's addressed.
    const billTo = quoteBillTo(
      quote,
      quote.customerId
        ? await loadCustomerBillTo(this.db, companyId, quote.customerId)
        : null,
    );
    const toEmail = input.toEmail?.trim() || billTo.email.trim();
    if (!toEmail) {
      throw new BadRequestException(
        'This quote has no email address to send it to.',
      );
    }

    const [store] = await this.db
      .select({ name: stores.name, storeEmail: stores.storeEmail })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, quote.storeId)))
      .limit(1)
      .execute();

    const quoteNumber = quote.quoteNumber ?? quote.id.slice(0, 8);
    const currency = (quote.currency || 'NGN').toUpperCase();

    const { pdfUrl } = await this.quotePdf.generateAndUploadPdf({
      companyId,
      generatedBy: actor.id,
      quoteId,
    });

    await this.email.sendQuoteToCustomer({
      toEmail,
      replyTo: store?.storeEmail || actor.email,
      companyId,
      storeId: quote.storeId,
      storeName: store?.name ?? 'Store',
      quoteNumber,
      customerName: billTo.attention || billTo.name,
      total: formatQuoteAmount(Number(quote.totalMinor ?? 0), currency),
      validUntil: quote.expiresAt
        ? quote.expiresAt.toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : null,
      message: input.message ?? null,
      pdfUrl,
    });

    // Only once the email is accepted: a quote that failed to send was not
    // sent.
    const sentAt = new Date();
    await this.db
      .update(quoteRequests)
      .set({ sentAt, updatedAt: sentAt })
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.id, quoteId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    await this.auditService.logAction({
      action: 'send',
      entity: 'quote_request',
      entityId: quoteId,
      userId: actor.id,
      ipAddress: ip,
      details: 'Sent quote to customer',
      changes: { companyId, quoteId, toEmail },
    });

    this.events.emit('quote.sent', {
      companyId,
      storeId: quote.storeId,
      quoteId,
      channel: 'email',
    });

    return { quoteId, sentAt, toEmail };
  }
}
