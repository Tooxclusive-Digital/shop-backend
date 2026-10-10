export interface BookingTransferDueTemplateData {
  serviceName: string;
  startAt: string;
  endAt?: string;
  guestName: string;
  storeName?: string;
  timezone?: string | null;
  locale?: string | null;

  amountMinor: number;
  currency: string;
  kind: 'deposit' | 'full';
  totalMinor: number;
  holdExpiresAt: string | null;
  reference: string;
  bankDetails: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber: string;
    sortCode?: string | null;
    instructions?: string | null;
  };

  contactEmail?: string | null;
  contactPhone?: string | null;
}

// Same palette and layout as booking-confirmed/booking-request-received:
// the same brand touchpoint. The time is held, not booked, so there's no
// "you're booked" language: the booking is confirmed once the money lands.
const BRAND = '#00626F';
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

export const bookingTransferDueHtml = (
  d: BookingTransferDueTemplateData,
): string => {
  const locale = d.locale || 'en-GB';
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
  const deadlineFmt = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });

  const start = new Date(d.startAt);
  const dateLine = dateFmt.format(start);
  const timeLine = d.endAt
    ? `${timeFmt.format(start)} – ${timeFmt.format(new Date(d.endAt))}`
    : timeFmt.format(start);

  const amount = money(d.amountMinor, d.currency, locale);
  const balanceMinor = Math.max(d.totalMinor - d.amountMinor, 0);
  const deadline = d.holdExpiresAt
    ? deadlineFmt.format(new Date(d.holdExpiresAt))
    : null;
  const store = esc(d.storeName ?? 'We');

  const bank = d.bankDetails;
  const bankRows = [
    bank.bankName ? row('Bank', esc(bank.bankName)) : '',
    bank.accountName
      ? row('Account name', esc(bank.accountName), { zebra: true })
      : '',
    row('Account number', esc(bank.accountNumber), { strong: true }),
    bank.sortCode ? row('Sort code', esc(bank.sortCode), { zebra: true }) : '',
    row('Payment reference', esc(d.reference), { strong: true }),
  ]
    .filter(Boolean)
    .join('');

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
    <title>Your time is held</title>
  </head>

  <body style="margin:0;padding:0;background-color:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;color:${INK};">

    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      Transfer ${amount}${deadline ? ` by ${esc(deadline)}` : ''} to confirm ${esc(d.serviceName)} on ${esc(dateLine)}.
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

            <tr>
              <td style="padding:6px 26px 0 26px">
                <div style="font-size:24px;font-weight:700;letter-spacing:-0.3px;">Your time is held</div>
                <div style="margin-top:8px;font-size:15px;color:${MUTED};line-height:1.6;">
                  Hi ${esc(d.guestName)}, transfer ${amount}${
                    deadline ? ` by ${esc(deadline)}` : ''
                  } to confirm your booking. It isn&rsquo;t confirmed until the payment arrives.
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid ${LINE};border-radius:10px;">
                  <tr>
                    <td align="center" style="padding:18px 16px;">
                      <div style="font-size:13px;text-transform:uppercase;letter-spacing:0.06em;color:${MUTED};">${esc(dateLine)}</div>
                      <div style="margin-top:6px;font-size:26px;font-weight:700;color:${BRAND};">${esc(timeLine)}</div>
                      <div style="margin-top:4px;font-size:14px;color:${INK};">${esc(d.serviceName)}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:10px;">
                  ${d.kind === 'deposit' ? 'Deposit to transfer' : 'Amount to transfer'}
                </div>
                <div style="font-size:26px;font-weight:700;color:${INK};">${amount}</div>
                ${
                  d.kind === 'deposit' && balanceMinor > 0
                    ? `<div style="margin-top:4px;font-size:13px;color:${MUTED};">The balance of ${money(balanceMinor, d.currency, locale)} is paid on the day.</div>`
                    : ''
                }
              </td>
            </tr>

            <tr>
              <td style="padding:18px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;overflow:hidden;">
                  ${bankRows}
                </table>
                <p style="margin:10px 0 0 0;font-size:13px;line-height:1.6;color:${MUTED};">
                  Use ${esc(d.reference)} as the payment reference so it can be matched to your booking.${
                    bank.instructions ? ` ${esc(bank.instructions)}` : ''
                  }
                </p>
              </td>
            </tr>

            <tr>
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:8px;">
                  What happens next
                </div>
                <p style="margin:0;font-size:14px;line-height:1.7;color:${INK};">
                  ${store} will confirm your booking once the payment arrives, and you&rsquo;ll get an email when they do.${
                    deadline
                      ? ` If it hasn&rsquo;t arrived by ${esc(deadline)}, the time is released for someone else.`
                      : ''
                  }
                </p>
                ${
                  contactBits.length
                    ? `<p style="margin:10px 0 0 0;font-size:14px;line-height:1.7;color:${INK};">
                         Already paid? Send your receipt to ${contactBits.join(' or ')} so it can be confirmed sooner.
                       </p>`
                    : ''
                }
              </td>
            </tr>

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
