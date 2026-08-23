import { Injectable } from '@nestjs/common';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BarcodeService } from 'src/domains/catalog/services/barcode.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CreditService } from 'src/domains/credits/credits.service';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { CampaignService } from 'src/domains/campaigns/services/campaigns.service';

export type NavUsageSignals = {
  bundles: boolean;
  barcodes: boolean;
  loyalty: boolean;
  credits: boolean;
  abandonedCarts: boolean;
  paymentLinks: boolean;
  discounts: boolean;
  campaigns: boolean;
};

// Backs the admin nav's progressive disclosure (see admin-sidebar.tsx on the
// frontend): a "More tools" group stays collapsed for each of these sections
// until the merchant has real usage, not just plan entitlement. One call
// covers every section that didn't already have a cheap count signal
// elsewhere — Reviews/Invoices/Blog/Quotes keep their own existing hooks
// since those are also used for tab counts/badges outside the sidebar, and
// duplicating that fetch here would be wasted work, not saved work.
@Injectable()
export class NavUsageSignalsService {
  constructor(
    private readonly products: ProductsService,
    private readonly barcodes: BarcodeService,
    private readonly loyalty: LoyaltyService,
    private readonly credits: CreditService,
    private readonly abandonedCarts: AbandonedCartService,
    private readonly paymentLinks: PaymentLinksService,
    private readonly discounts: DiscountCodesService,
    private readonly campaigns: CampaignService,
  ) {}

  async getSignals(
    companyId: string,
    storeId?: string,
  ): Promise<NavUsageSignals> {
    const [
      bundlesCount,
      barcodesCount,
      loyaltyCount,
      creditsCount,
      abandonedCartsCount,
      paymentLinksCount,
      discountsCount,
      campaignsCount,
    ] = await Promise.all([
      this.products.countBundles(companyId),
      this.barcodes.countGenerated(companyId),
      this.loyalty.countLedgerActivity(companyId),
      this.credits.countTransactions(companyId),
      this.abandonedCarts.countAbandonedCarts(companyId, storeId),
      this.paymentLinks.count(companyId, storeId),
      this.discounts.count(companyId),
      storeId
        ? this.campaigns
            .list(companyId, { storeId, limit: 1, offset: 0 })
            .then((r) => r.count)
        : Promise.resolve(0),
    ]);

    return {
      bundles: bundlesCount > 0,
      barcodes: barcodesCount > 0,
      loyalty: loyaltyCount > 0,
      credits: creditsCount > 0,
      abandonedCarts: abandonedCartsCount > 0,
      paymentLinks: paymentLinksCount > 0,
      discounts: discountsCount > 0,
      campaigns: campaignsCount > 0,
    };
  }
}
