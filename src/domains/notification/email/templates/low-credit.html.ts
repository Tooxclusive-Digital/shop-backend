import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface LowCreditTemplateData {
  companyName: string;
  ownerName: string;
  balance: number;
  depleted: boolean;
  topUpUrl: string;
}

// What credits pay for today: campaign emails, abandoned-cart reminders,
// AI writing (products, categories, SEO) and Partner API calls. There is
// no SMS sending, so don't mention it.
const USES =
  'campaign emails, cart reminders, AI writing and Partner API calls';

export const lowCreditHtml = (d: LowCreditTemplateData): string => {
  const left = `${d.balance} credit${d.balance === 1 ? '' : 's'}`;
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: d.depleted
      ? 'You’re out of credits'
      : 'Your credits are running low',
    preheader: d.depleted
      ? `${d.companyName} has run out of credits. Campaign emails, cart reminders, AI writing and API calls are paused until you top up.`
      : `${d.companyName} has ${left} left. Top up before they run out.`,
    eyebrow: d.companyName,
    headline: d.depleted ? 'You’re out of credits' : `You have ${left} left`,
    intro: d.depleted
      ? `${esc(d.ownerName)}, ${strong(d.companyName)} has used all its credits, so ${USES} are paused until you top up.`
      : `${esc(d.ownerName)}, ${strong(d.companyName)} is down to ${strong(left)}. Credits pay for ${USES}, and those stop when the credits run out.`,
    blocks: [
      d.depleted && {
        type: 'callout',
        tone: 'critical',
        title: 'Paused until you top up',
        html: 'Campaign emails, cart reminders, AI writing and Partner API calls won’t go through.',
      },
      { type: 'button', label: 'Top up credits', href: d.topUpUrl },
    ],
    footerNote: `You’re getting this because you manage billing for ${esc(d.companyName)} on SalesCenta.`,
  });
};
