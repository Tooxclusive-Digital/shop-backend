import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  dealActivities,
  dealProducts,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { DealAccessService, DealActor } from './deal-access.service';

export type DealQuoteInput = {
  /** Needed when the customer has no email on file: quotes go by email. */
  customerEmail?: string | null;
  customerName?: string | null;
  paymentTerms?: string | null;
  customerNote?: string | null;
};

/**
 * A quote started from a deal: the deal's customer and products, linked
 * back to the deal, so sending, converting and payment move it along.
 */
@Injectable()
export class DealQuotesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly quotes: QuoteService,
  ) {}

  async create(
    actor: DealActor,
    dealId: string,
    input: DealQuoteInput,
    user?: User,
    ip?: string,
  ) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    if (deal.archivedAt) {
      throw new BadRequestException('Restore this deal to quote for it');
    }

    const [customer] = await this.db
      .select({
        displayName: customers.displayName,
        email: customers.billingEmail,
      })
      .from(customers)
      .where(eq(customers.id, deal.customerId))
      .limit(1)
      .execute();
    const email = input.customerEmail?.trim() || customer?.email?.trim();
    if (!email) {
      throw new BadRequestException(
        "Add the customer's email: quotes are sent by email",
      );
    }

    const lines = (await this.db
      .select()
      .from(dealProducts)
      .where(eq(dealProducts.dealId, deal.id))
      .orderBy(dealProducts.position)
      .execute()) as (typeof dealProducts.$inferSelect)[];
    const catalogue = lines.filter((l) => l.variantId);
    const written = lines.filter((l) => !l.variantId);

    const quote = await this.quotes.create(
      actor.companyId,
      {
        storeId: deal.storeId,
        customerId: deal.customerId,
        customerEmail: email,
        customerName:
          input.customerName?.trim() || customer?.displayName || undefined,
        paymentTerms: input.paymentTerms?.trim() || undefined,
        customerNote: input.customerNote?.trim() || undefined,
        meta: { isAdmin: true },
        dealId: deal.id,
        // Catalogue lines at today's price, as any new quote prices them.
        items: catalogue.map((l) => ({
          productId: l.productId ?? undefined,
          variantId: l.variantId ?? undefined,
          name: l.name,
          quantity: l.quantity,
        })),
      },
      user,
      ip,
    );

    // Written-in lines at the price on the deal. Quote prices are whole
    // naira; the deal keeps kobo.
    for (const l of written) {
      await this.quotes.addCustomItem(
        actor.companyId,
        quote.id,
        {
          name: l.name,
          unitPrice: Math.round(Number(l.unitPriceMinor) / 100),
          quantity: l.quantity,
        },
        user,
        ip,
      );
    }

    await this.db
      .insert(dealActivities)
      .values({
        companyId: deal.companyId,
        dealId: deal.id,
        type: 'field_change',
        createdByUserId: actor.id,
        meta: {
          field: 'quote',
          quoteId: quote.id,
          quoteNumber: quote.quoteNumber,
        },
      })
      .execute();

    return { quoteId: quote.id as string };
  }
}
