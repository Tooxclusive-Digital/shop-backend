export interface DepositReceivedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  timezone?: string | null;
  locale?: string | null;

  currency?: string | null;
  depositPercent?: number | null;
  depositMinor: number;
  totalMinor?: number | null;

  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
}

const BRAND = '#00626F';
const SUCCESS_BG = '#f0fdf4';
const SUCCESS_BORDER = '#bbf7d0';
const SUCCESS_TEXT = '#166534';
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

export const depositReceivedHtml = (d: DepositReceivedTemplateData): string => {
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
  const timeLine = timeFmt.format(start);

  const hasBalance = !!d.totalMinor && d.totalMinor > d.depositMinor;
  const balanceMinor = hasBalance
    ? (d.totalMinor as number) - d.depositMinor
    : 0;

  const detailRows = [
    row('Service', esc(d.serviceName)),
    row('Date', esc(dateLine), { zebra: true }),
    row('Time', esc(timeLine), { strong: true }),
    d.reference ? row('Reference', esc(d.reference), { zebra: true }) : '',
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
    <title>Deposit Received</title>
  </head>

  <body style="margin:0;padding:0;background-color:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;color:${INK};">

    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      We've received your deposit for ${esc(d.serviceName)} on ${esc(dateLine)}.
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
                <div style="font-size:24px;font-weight:700;letter-spacing:-0.3px;">Deposit received</div>
                <div style="margin-top:8px;font-size:15px;color:${MUTED};line-height:1.6;">
                  Hi ${esc(d.guestName)}, we&rsquo;ve received your deposit of
                  <strong style="color:${INK};">${money(d.depositMinor, currency, locale)}</strong>
                  for your booking below.
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;overflow:hidden;">
                  ${detailRows}
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 26px 0 26px;">
                <div style="padding:12px 14px;background-color:${SUCCESS_BG};border:1px solid ${SUCCESS_BORDER};border-radius:8px;font-size:13px;line-height:1.6;color:${SUCCESS_TEXT};">
                  <strong>Deposit of ${money(d.depositMinor, currency, locale)}${d.depositPercent ? ` (${d.depositPercent}%)` : ''} received.</strong>
                  ${
                    hasBalance
                      ? ` The remaining balance of ${money(balanceMinor, currency, locale)} is due on the day.`
                      : ' Your booking is secured.'
                  }
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:8px;">
                  Questions?
                </div>
                <p style="margin:0;font-size:14px;line-height:1.7;color:${INK};">
                  ${contactBits.length ? `Reach us at ${contactBits.join(' or ')}.` : 'Just reply to this email.'}
                </p>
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
