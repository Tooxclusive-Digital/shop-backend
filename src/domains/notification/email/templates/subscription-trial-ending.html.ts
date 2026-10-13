import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SubscriptionTrialEndingTemplateData {
  companyName: string;
  ownerName: string;
  daysLeft: number;
  trialEndsAt: string;
  upgradePlanUrl: string;
}

export const subscriptionTrialEndingHtml = (
  d: SubscriptionTrialEndingTemplateData,
): string => {
  const days = `${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'}`;
  const headline =
    d.daysLeft <= 0
      ? 'Your trial ends today'
      : d.daysLeft === 1
        ? 'Your trial ends tomorrow'
        : `Your trial ends in ${days}`;
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: headline,
    preheader: `Choose a plan by ${d.trialEndsAt} to keep ${d.companyName} running.`,
    eyebrow: d.companyName,
    headline,
    intro: `Hi ${esc(d.ownerName)}, the free trial for ${strong(d.companyName)} ends on ${strong(d.trialEndsAt)}. After that the dashboard locks until you choose a plan, so orders, campaigns and your data are out of reach.`,
    blocks: [
      { type: 'button', label: 'Choose a plan', href: d.upgradePlanUrl },
      {
        type: 'note',
        html: 'Nothing is deleted when a trial ends. Questions about plans? Reply to this email and a person will answer.',
      },
    ],
    footerNote:
      'You’re getting this because you have a SalesCenta trial. If you’ve already chosen a plan, you can ignore it.',
  });
};
