// Merchant onboarding drip: the welcome at signup, then one follow-up.
import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

const SIGN_OFF = '— Tyler, SalesCenta';

export const onboardingWelcomeHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: `Welcome to SalesCenta, ${d.firstName}`,
    preheader: `Welcome to SalesCenta, ${d.firstName}. Your store is a few steps away.`,
    headline: `Welcome to SalesCenta, ${d.firstName}`,
    intro:
      'I’m Tyler, and I lead the team building SalesCenta. We built it for businesses like yours: your products, orders, customers, deliveries and marketing in one place, made for how business is actually done here.',
    blocks: [
      {
        type: 'text',
        html: 'Your account is live now, and there’s real work you can get done in the next few minutes:',
      },
      {
        type: 'steps',
        items: [
          {
            title: 'Add your first product',
            html: 'A photo, a price and a stock count. It takes under two minutes from your phone.',
          },
          {
            title: 'Make the storefront yours',
            html: 'Pick a theme and add your logo and colours, so it looks like your brand, not a template.',
          },
          {
            title: 'Share your store link',
            html: 'Put it in your Instagram bio or WhatsApp status. Customers can order and pay straight away.',
          },
        ],
      },
      { type: 'button', label: 'Set up your store', href: d.dashboardUrl },
      {
        type: 'text',
        html: 'In a couple of days I’ll send one short email with a few more things worth setting up, and that’s it. If you ever need anything, reply to this email. A real person reads it.',
      },
      { type: 'text', html: SIGN_OFF },
    ],
    footerNote: 'You’re getting this because you created a SalesCenta account.',
  });

/**
 * The one follow-up, two days after signup, sent only to merchants who
 * haven't added a product yet. The welcome already covers products, the
 * storefront and the store link, so this carries what it doesn't.
 */
export const onboardingGettingStartedHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'A few things worth setting up this week',
    preheader:
      'A few things worth setting up this week, and where to get help.',
    headline: 'A few things worth setting up this week',
    intro: `${esc(d.firstName)}, once your first products are in, these make the biggest difference:`,
    blocks: [
      {
        type: 'list',
        items: [
          `${strong('Delivery and pickup.')} Delivery zones with your own fees, or pickup for walk-ins.`,
          `${strong('Sales and invoices.')} Record WhatsApp and walk-in sales too; invoices and receipts are made for you.`,
          `${strong('A promotion.')} Discount codes with end dates and usage limits, to share on your socials.`,
          `${strong('Your numbers.')} Sales and best sellers, live on your dashboard.`,
        ],
      },
      { type: 'button', label: 'Open your dashboard', href: d.dashboardUrl },
      {
        type: 'text',
        html: 'Stuck on anything? Reply to this email or use Help & Support in the app. A real person answers.',
      },
      { type: 'text', html: SIGN_OFF },
    ],
    footerNote: 'You’re getting this because you created a SalesCenta account.',
  });
