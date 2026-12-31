import { PLATFORM_BRAND, esc, renderEmail } from '../layout';

export interface WorkerStoppedTemplateData {
  /** When a scheduled job last finished. */
  lastRun: Date;
}

const HEALTH_URL = 'https://support.salescenta.com/admin/health';

export const WORKER_STOPPED_SUBJECT = 'SalesCenta: the worker has stopped';

const lagosTime = (d: Date) =>
  `${d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })} on ${d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Africa/Lagos',
  })}`;

/**
 * To the support app's owners when no scheduled job has run for a while.
 * Sent by the main backend, once each time the worker stops.
 */
export const workerStoppedHtml = (d: WorkerStoppedTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: WORKER_STOPPED_SUBJECT,
    preheader: `No scheduled job has run since ${lagosTime(d.lastRun)}.`,
    headline: 'The worker has stopped',
    intro: esc(
      `No scheduled job has run since ${lagosTime(d.lastRun)}. The main backend is still up, so shops and the admin should still open.`,
    ),
    blocks: [
      { type: 'heading', text: 'What isn’t happening' },
      {
        type: 'list',
        items: [
          'Card and booking payments with a lost confirmation aren’t being found',
          'Plans aren’t renewing or ending',
          'Campaigns, reminders and automations aren’t going out',
          'Stock held for unpaid orders isn’t being freed',
        ],
      },
      { type: 'heading', text: 'What to do' },
      {
        type: 'text',
        html: 'Restart the worker service in Railway, then open Health. Jobs that run often catch up within minutes. A daily job that was due while it was down waits for its next time.',
      },
      { type: 'button', label: 'Open Health', href: HEALTH_URL },
    ],
    footerNote:
      'Sent to owners in the support app, once each time the worker stops.',
  });
