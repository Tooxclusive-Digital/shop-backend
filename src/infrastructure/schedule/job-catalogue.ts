/**
 * Every scheduled job, as the support app's Health page names it. A new
 * @Cron needs an entry here and @TrackJob on its method (a test checks).
 */
export type JobInfo = {
  label: string;
  /** What stops happening when it doesn't run. */
  does: string;
  every: string;
  /** Minutes since its last run before it counts as late: its usual gap,
   * and room for a deploy to have landed on it. */
  lateAfter: number;
};

const HOUR = 60;
const DAY = 24 * HOUR;

const MINUTELY = { every: 'Every minute', lateAfter: 15 };
const QUARTER_HOURLY = { every: 'Every 15 minutes', lateAfter: HOUR };
const HALF_HOURLY = { every: 'Every 30 minutes', lateAfter: 2 * HOUR };
const HOURLY = { every: 'Every hour', lateAfter: 3 * HOUR };
const SIX_HOURLY = { every: 'Every 6 hours', lateAfter: 13 * HOUR };
const TWICE_DAILY = { every: 'Twice a day', lateAfter: 26 * HOUR };
const DAILY = { every: 'Every day', lateAfter: 26 * HOUR };
const WEEKLY = { every: 'Every week', lateAfter: 8 * DAY };
const WEEKENDS = { every: 'Weekends', lateAfter: 8 * DAY };

const catalogue = {
  // Money
  'checkout-payments': {
    label: 'Card payments',
    does: 'Finds card payments whose confirmation never arrived and makes the order.',
    ...QUARTER_HOURLY,
  },
  'booking-payments': {
    label: 'Booking payments',
    does: 'Finds booking payments whose confirmation never arrived.',
    ...QUARTER_HOURLY,
  },
  'paystack-payouts': {
    label: 'Paystack payouts',
    does: "Brings in what Paystack has paid out to merchants' banks.",
    ...TWICE_DAILY,
  },
  'wallet-release': {
    label: 'Wallet money released',
    does: "Makes merchants' held money available to pay out.",
    ...DAILY,
  },
  'wallet-payout-runs': {
    label: 'Weekly payouts prepared',
    does: 'Prepares the weekly payouts for approval.',
    ...WEEKLY,
  },
  'wallet-transfers': {
    label: 'Payout transfers checked',
    does: 'Checks payouts whose result never arrived.',
    ...HALF_HOURLY,
  },
  'order-invoices': {
    label: 'Unpaid invoices',
    does: 'Moves draft orders on once their invoice has been out for 12 hours.',
    ...SIX_HOURLY,
  },
  // Plans
  'plan-endings': {
    label: 'Plan endings and renewals',
    does: 'Renews paid plans and ends trials and plans that ran out.',
    ...DAILY,
  },
  'plan-invoices': {
    label: 'Plan invoices',
    does: "Issues merchants' next plan invoice before it's due.",
    ...DAILY,
  },
  'plan-reminders': {
    label: 'Plan reminders',
    does: 'Emails merchants whose trial or plan is about to end.',
    ...DAILY,
  },
  'low-credits': {
    label: 'Low credit warnings',
    does: 'Emails merchants who are running out of credits.',
    ...DAILY,
  },
  // Orders and stock
  'stock-holds': {
    label: 'Stock holds freed',
    does: "Frees stock held for orders that weren't paid in time.",
    ...QUARTER_HOURLY,
  },
  'abandoned-carts': {
    label: 'Cart reminders',
    does: 'Finds abandoned carts and reminds the shopper.',
    ...HALF_HOURLY,
  },
  'review-requests': {
    label: 'Review requests',
    does: 'Emails customers a link to review what they bought.',
    ...HOURLY,
  },
  // Bookings
  'booking-reminders': {
    label: 'Booking reminders',
    does: 'Reminds customers of an appointment coming up.',
    ...QUARTER_HOURLY,
  },
  'booking-holds': {
    label: 'Booking holds freed',
    does: "Frees times held for bookings that weren't paid.",
    ...QUARTER_HOURLY,
  },
  // Messages
  'campaign-sends': {
    label: 'Scheduled campaigns',
    does: 'Sends email campaigns when their time comes.',
    ...MINUTELY,
  },
  'campaign-bounces': {
    label: 'Bounced addresses',
    does: 'Stops campaigns going to addresses that bounce.',
    ...SIX_HOURLY,
  },
  automations: {
    label: 'Automations',
    does: "Does the work merchants' automations are set to do.",
    ...HOURLY,
  },
  'daily-nudges': {
    label: 'Daily suggestions',
    does: "Prepares each shop's suggestions for the phone app.",
    ...DAILY,
  },
  // Links to other services
  'exchange-rates': {
    label: 'Exchange rates',
    does: "Refreshes the rates behind prices in a shopper's currency.",
    ...DAILY,
  },
  'zoho-invoices': {
    label: 'Zoho invoices',
    does: 'Brings payments recorded in Zoho back to the invoice.',
    ...MINUTELY,
  },
  // Looking after SalesCenta
  'health-checks': {
    label: 'Health checks',
    does: 'Runs the checks on this page and emails owners what is new.',
    ...DAILY,
  },
  'assistant-review': {
    label: 'AI Assistant review',
    does: 'Emails SalesCenta the AI Assistant conversations worth a look.',
    ...DAILY,
  },
  'assistant-chats': {
    label: 'Old AI Assistant chats',
    does: 'Deletes chats past their keep date.',
    ...DAILY,
  },
  'sample-baskets': {
    label: 'Sample shop baskets',
    does: 'Clears baskets left in sample shops.',
    ...DAILY,
  },
  'centahr-keys': {
    label: 'CentaHR request keys',
    does: 'Clears old request keys from the CentaHR connection.',
    ...DAILY,
  },
  'export-files': {
    label: 'Old export files',
    does: 'Deletes export files that have been downloaded.',
    ...WEEKENDS,
  },
  'temp-files': {
    label: 'Temporary files',
    does: 'Deletes files left over from uploads.',
    ...WEEKENDS,
  },
} satisfies Record<string, JobInfo>;

export type JobKey = keyof typeof catalogue;
export const JOBS: Record<JobKey, JobInfo> = catalogue;
