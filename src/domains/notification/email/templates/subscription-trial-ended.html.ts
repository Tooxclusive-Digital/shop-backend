import { PLATFORM_BRAND, esc, link, renderEmail, strong } from '../layout';

export interface SubscriptionTrialEndedTemplateData {
  companyName: string;
  ownerName: string;
  storeUrl?: string | null;
  upgradePlanUrl: string;
}

export const subscriptionTrialEndedHtml = (
  d: SubscriptionTrialEndedTemplateData,
): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Your SalesCenta trial has ended',
    preheader:
      'Your trial has ended. Choose a plan to get back into your dashboard.',
    eyebrow: d.companyName,
    headline: 'Your trial has ended',
    intro: `Hi ${esc(d.ownerName)}, the free trial for ${strong(d.companyName)} has ended, so your dashboard is locked until you choose a plan.`,
    blocks: [
      {
        type: 'text',
        html: 'Nothing has been deleted. Your products, orders and customers are exactly as you left them, and they’ll be there the moment you subscribe.',
      },
      d.storeUrl && {
        type: 'text',
        html: `Your store at ${link(d.storeUrl.replace(/^https?:\/\//, ''), d.storeUrl)} is still online for your customers.`,
      },
      { type: 'button', label: 'Choose a plan', href: d.upgradePlanUrl },
      {
        type: 'note',
        html: 'If something wasn’t working for you, reply and tell us. A real person reads every one.',
      },
    ],
    footerNote:
      'You’re getting this because your SalesCenta trial has ended. If you’ve already subscribed, you can ignore it.',
  });
