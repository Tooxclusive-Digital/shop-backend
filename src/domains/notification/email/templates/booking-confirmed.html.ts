export interface BookingConfirmedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  /** Appointment end, so the guest can see how long to set aside. */
  endAt?: string;
  durationMinutes?: number | null;
  /** IANA zone the times should be rendered in, e.g. "Europe/London". */
  timezone?: string | null;
  locale?: string | null;

  /** Money, in minor units, snapshotted on the appointment. */
  priceMinor?: number | null;
  currency?: string | null;
  depositPercent?: number | null;
  depositMinor?: number | null;
  /**
   * Already paid towards the booking (paid online to book, or a deposit
   * the merchant recorded). Shown as paid, with any balance due on the
   * day, in place of the "deposit required" notice and bank details.
   */
  paidMinor?: number | null;

  addons?: { name: string; priceMinor: number; response?: string }[];

  /** Only present when bank transfer is enabled on the store. */
  bankDetails?: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber?: string | null;
    sortCode?: string | null;
    instructions?: string | null;
  } | null;

  /** Where the guest can read the booking terms in full. */
  termsUrl?: string | null;
  /** Shown so the guest knows how to reach a human to change/cancel. */
  contactEmail?: string | null;
  contactPhone?: string | null;
  /** Free-text note from the merchant, e.g. arrival instructions. */
  notes?: string | null;
  /** Human reference the guest can quote — short id is enough. */
  reference?: string | null;
}

const BRAND = '#00626F';
// Amber "action needed" treatment for the deposit-due callout — a plain
// muted paragraph read as an optional footnote, not a real payment
// obligation the booking depends on.
const ALERT_BG = '#fffbeb';
const ALERT_BORDER = '#fde68a';
const ALERT_TEXT = '#92400e';
const INK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#eef2f6';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(minor: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

/** One label/value row in the details table. */
function row(
  label: string,
  value: string,
  opts: { strong?: boolean; zebra?: boolean } = {},
): string {
  return `
    <tr style="${opts.zebra ? `background-color:#f8fafc;` : ''}border-top:1px solid ${LINE};">
      <td style="padding:12px 16px;font-size:14px;color:${MUTED};white-space:nowrap;">${label}</td>
      <td style="padding:12px 16px;font-size:14px;${
        opts.strong ? `font-weight:700;color:${BRAND};` : `color:${INK};`
      }">${value}</td>
    </tr>`;
}

export const bookingConfirmedHtml = (
  d: BookingConfirmedTemplateData,
): string => {
  const locale = d.locale || 'en-GB';
  const currency = d.currency || 'GBP';
  const tz = d.timezone || undefined;

  const dateFmt = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: tz,
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });

  const start = new Date(d.startAt);
  const dateLine = dateFmt.format(start);
  const timeLine = d.endAt
    ? `${timeFmt.format(start)} – ${timeFmt.format(new Date(d.endAt))}`
    : timeFmt.format(start);

  const addons = d.addons ?? [];
  const addonsTotal = addons.reduce((sum, a) => sum + (a.priceMinor || 0), 0);
  const total = (d.priceMinor ?? 0) + addonsTotal;

  const paidMinor = d.paidMinor && d.paidMinor > 0 ? d.paidMinor : 0;
  const isPaid = paidMinor > 0;
  const balanceAfterPaidMinor = Math.max(total - paidMinor, 0);
  // Once something's paid there's no deposit left to ask for.
  const hasDeposit = !isPaid && !!d.depositMinor && d.depositMinor > 0;
  const balanceMinor = hasDeposit ? total - (d.depositMinor as number) : 0;
  // Lets the deposit alert point straight at the bank details block
  // below instead of the vaguer "we'll be in touch" when we actually
  // have somewhere to tell them to pay.
  const hasBankDetails = !!d.bankDetails?.accountNumber;

  const detailRows = [
    row('Service', esc(d.serviceName)),
    row('Date', esc(dateLine), { zebra: true }),
    row('Time', esc(timeLine), { strong: true }),
    d.durationMinutes
      ? row('Duration', `${d.durationMinutes} minutes`, { zebra: true })
      : '',
    d.reference ? row('Reference', esc(d.reference)) : '',
  ]
    .filter(Boolean)
    .join('');

  const addonRows = addons
    .map(
      (a) => `
      <tr>
        <td style="padding:6px 0;font-size:14px;color:${INK};">
          ${esc(a.name)}
          ${a.response ? `<div style="margin-top:2px;font-size:12px;color:${MUTED};">${esc(a.response)}</div>` : ''}
        </td>
        <td align="right" style="padding:6px 0;font-size:14px;color:${MUTED};">${money(a.priceMinor, currency, locale)}</td>
      </tr>`,
    )
    .join('');

  const paymentBlock = d.priceMinor
    ? `
    <tr>
      <td style="padding:22px 26px 0 26px;">
        <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:10px;">
          Payment
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;padding:14px 16px;">
          <tr>
            <td style="padding:6px 0;font-size:14px;color:${INK};">${esc(d.serviceName)}</td>
            <td align="right" style="padding:6px 0;font-size:14px;color:${MUTED};">${money(d.priceMinor, currency, locale)}</td>
          </tr>
          ${addonRows}
          <tr>
            <td colspan="2" style="padding:8px 0 0 0;"><div style="height:1px;background:${LINE};"></div></td>
          </tr>
          <tr>
            <td style="padding:10px 0 0 0;font-size:15px;font-weight:700;color:${INK};">Total</td>
            <td align="right" style="padding:10px 0 0 0;font-size:15px;font-weight:700;color:${INK};">${money(total, currency, locale)}</td>
          </tr>
          ${
            isPaid
              ? `
          <tr>
            <td style="padding:10px 0 0 0;font-size:14px;font-weight:700;color:${BRAND};">Paid</td>
            <td align="right" style="padding:10px 0 0 0;font-size:14px;font-weight:700;color:${BRAND};">${money(paidMinor, currency, locale)}</td>
          </tr>
          ${
            balanceAfterPaidMinor > 0
              ? `
          <tr>
            <td style="padding:4px 0 0 0;font-size:13px;color:${MUTED};">Balance on the day</td>
            <td align="right" style="padding:4px 0 0 0;font-size:13px;color:${MUTED};">${money(balanceAfterPaidMinor, currency, locale)}</td>
          </tr>`
              : ''
          }`
              : ''
          }
          ${
            hasDeposit
              ? `
          <tr>
            <td style="padding:10px 0 0 0;font-size:14px;font-weight:700;color:${BRAND};">
              Deposit due${d.depositPercent ? ` (${d.depositPercent}%)` : ''}
            </td>
            <td align="right" style="padding:10px 0 0 0;font-size:14px;font-weight:700;color:${BRAND};">${money(d.depositMinor as number, currency, locale)}</td>
          </tr>
          <tr>
            <td style="padding:4px 0 0 0;font-size:13px;color:${MUTED};">Balance on the day</td>
            <td align="right" style="padding:4px 0 0 0;font-size:13px;color:${MUTED};">${money(balanceMinor, currency, locale)}</td>
          </tr>`
              : ''
          }
        </table>
        ${
          isPaid
            ? `
        <p style="margin:10px 0 0 0;font-size:13px;line-height:1.6;color:${MUTED};">
          ${
            balanceAfterPaidMinor > 0
              ? `Thanks for paying ${money(paidMinor, currency, locale)} to book. The balance of ${money(balanceAfterPaidMinor, currency, locale)} is paid on the day.`
              : 'Paid in full. Nothing more to pay on the day.'
          }
        </p>`
            : hasDeposit
              ? `
        <div style="margin-top:10px;padding:12px 14px;background-color:${ALERT_BG};border:1px solid ${ALERT_BORDER};border-radius:8px;font-size:13px;line-height:1.6;color:${ALERT_TEXT};">
          <strong>A deposit of ${money(d.depositMinor as number, currency, locale)} is required to secure this booking.</strong>
          Nothing has been charged online yet — ${
            hasBankDetails
              ? 'please pay to the bank details below.'
              : 'we&rsquo;ll be in touch to arrange payment.'
          } Your booking isn&rsquo;t guaranteed until the deposit is paid.
        </div>`
              : `
        <p style="margin:10px 0 0 0;font-size:13px;line-height:1.6;color:${MUTED};">
          Payment is arranged directly with us — nothing has been charged online, and no deposit is required to book.
        </p>`
        }
      </td>
    </tr>`
    : '';

  // Only rendered when bank transfer is enabled and an account number is
  // actually set — a merchant with the method toggled on but no details
  // filled in yet shouldn't get a blank/broken-looking block.
  const bankDetailsBlock =
    !isPaid && d.bankDetails?.accountNumber
      ? `
    <tr>
      <td style="padding:18px 26px 0 26px;">
        <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:10px;">
          Bank Transfer Details
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;">
          ${[
            d.bankDetails.bankName
              ? row('Bank', esc(d.bankDetails.bankName))
              : '',
            d.bankDetails.accountName
              ? row('Account name', esc(d.bankDetails.accountName), {
                  zebra: true,
                })
              : '',
            row('Account number', esc(d.bankDetails.accountNumber), {
              strong: true,
            }),
            d.bankDetails.sortCode
              ? row('Sort code', esc(d.bankDetails.sortCode), { zebra: true })
              : '',
          ].join('')}
        </table>
        ${
          d.bankDetails.instructions
            ? `<p style="margin:10px 0 0 0;font-size:13px;line-height:1.6;color:${MUTED};">${esc(d.bankDetails.instructions)}</p>`
            : ''
        }
      </td>
    </tr>`
      : '';

  const contactBits = [
    d.contactEmail
      ? `<a href="mailto:${esc(d.contactEmail)}" style="color:${BRAND};text-decoration:underline;">${esc(d.contactEmail)}</a>`
      : '',
    d.contactPhone
      ? `<a href="tel:${esc(d.contactPhone.replace(/\s+/g, ''))}" style="color:${BRAND};text-decoration:underline;">${esc(d.contactPhone)}</a>`
      : '',
  ].filter(Boolean);

  return `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Booking Confirmed</title>
  </head>

  <body style="margin:0;padding:0;background-color:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;color:${INK};">

    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${hasDeposit ? 'Your slot is reserved' : 'You&rsquo;re booked'} — ${esc(d.serviceName)} on ${esc(dateLine)} at ${esc(timeLine)}.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background-color:#ffffff;border-radius:14px;overflow:hidden;border:1px solid ${LINE};box-shadow:0 10px 30px rgba(15,23,42,0.08);">

            <tr><td style="height:6px;background-color:${BRAND}"></td></tr>

            <tr>
              <td style="padding:22px 26px 10px 26px;font-size:15px;font-weight:700;color:${INK};">
                ${esc(d.storeName ?? 'Your appointment')}
              </td>
            </tr>

            <!-- Headline: the answer to "am I booked?" -->
            <tr>
              <td style="padding:6px 26px 0 26px">
                <div style="font-size:24px;font-weight:700;letter-spacing:-0.3px;">${hasDeposit ? 'Your slot is reserved' : 'You&rsquo;re booked'}</div>
                <div style="margin-top:8px;font-size:15px;color:${MUTED};line-height:1.6;">
                  Hi ${esc(d.guestName)}, your appointment is confirmed${
                    hasDeposit
                      ? ` — a deposit is required to secure it, see below`
                      : ' — no further action needed'
                  }. We look forward to seeing you.
                </div>
              </td>
            </tr>

            <!-- When: repeated large, because it's the one thing they'll come back for -->
            <tr>
              <td style="padding:20px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid ${LINE};border-radius:10px;">
                  <tr>
                    <td align="center" style="padding:18px 16px;">
                      <div style="font-size:13px;text-transform:uppercase;letter-spacing:0.06em;color:${MUTED};">${esc(dateLine)}</div>
                      <div style="margin-top:6px;font-size:26px;font-weight:700;color:${BRAND};">${esc(timeLine)}</div>
                      ${
                        d.timezone
                          ? `<div style="margin-top:4px;font-size:12px;color:${MUTED};">${esc(d.timezone.replace(/_/g, ' '))}</div>`
                          : ''
                      }
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;overflow:hidden;border-top:none;">
                  ${detailRows}
                </table>
              </td>
            </tr>

            ${paymentBlock}

            ${bankDetailsBlock}

            ${
              d.notes
                ? `
            <tr>
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:8px;">
                  Before you arrive
                </div>
                <div style="font-size:14px;line-height:1.7;color:${INK};">${esc(d.notes)}</div>
              </td>
            </tr>`
                : ''
            }

            <!-- Change/cancel: the most likely reason they reply -->
            <tr>
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:8px;">
                  Need to change or cancel?
                </div>
                <p style="margin:0;font-size:14px;line-height:1.7;color:${INK};">
                  Please let us know as early as you can so we can offer the time to someone else.
                  ${contactBits.length ? `Reach us at ${contactBits.join(' or ')}.` : 'Just reply to this email.'}
                </p>
                ${
                  d.termsUrl
                    ? `<p style="margin:10px 0 0 0;font-size:13px;line-height:1.7;color:${MUTED};">
                         Cancellation and other conditions are set out in our
                         <a href="${esc(d.termsUrl)}" style="color:${BRAND};text-decoration:underline;">Booking Terms &amp; Conditions</a>.
                       </p>`
                    : ''
                }
              </td>
            </tr>

            <!-- Closing spacer. No "questions? reply to this email" line
                 here — the change/cancel block above already gives the
                 contact details, so repeating it just adds noise. -->
            <tr>
              <td style="padding:8px 26px 26px 26px;"></td>
            </tr>

          </table>

          <table width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px">
            <tr>
              <td style="padding:14px 6px 0 6px;text-align:center;">
                <span style="font-size:11px;color:#94a3b8;vertical-align:middle;">Powered by</span>
                <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:14px;width:auto;vertical-align:middle;margin-left:6px;" />
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
};
