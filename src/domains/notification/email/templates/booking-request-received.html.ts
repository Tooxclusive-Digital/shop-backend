export interface BookingRequestReceivedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  endAt?: string;
  timezone?: string | null;
  locale?: string | null;

  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
}

// Same palette as booking-confirmed/booking-cancelled — same brand
// touchpoint. Deliberately no "you're booked" language anywhere: nothing
// is confirmed yet, the merchant still has to accept it.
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

export const bookingRequestReceivedHtml = (
  d: BookingRequestReceivedTemplateData,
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

  const start = new Date(d.startAt);
  const dateLine = dateFmt.format(start);
  const timeLine = d.endAt
    ? `${timeFmt.format(start)} – ${timeFmt.format(new Date(d.endAt))}`
    : timeFmt.format(start);

  const detailRows = [
    row('Service', esc(d.serviceName)),
    row('Requested date', esc(dateLine), { zebra: true }),
    row('Requested time', esc(timeLine)),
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
    <title>Booking Request Received</title>
  </head>

  <body style="margin:0;padding:0;background-color:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;color:${INK};">

    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      Your request for ${esc(d.serviceName)} on ${esc(dateLine)} has been sent — we'll confirm shortly.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background-color:#ffffff;border-radius:14px;overflow:hidden;border:1px solid ${LINE};box-shadow:0 10px 30px rgba(15,23,42,0.08);">

            <tr><td style="height:6px;background-color:${BRAND}"></td></tr>

            <tr>
              <td style="padding:22px 26px 10px 26px;font-size:15px;font-weight:700;color:${INK};">
                ${esc(d.storeName ?? 'Your appointment request')}
              </td>
            </tr>

            <tr>
              <td style="padding:6px 26px 0 26px">
                <div style="font-size:24px;font-weight:700;letter-spacing:-0.3px;">Request received</div>
                <div style="margin-top:8px;font-size:15px;color:${MUTED};line-height:1.6;">
                  Hi ${esc(d.guestName)}, thanks for your booking request. We'll get back to you shortly to confirm the details below.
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
              <td style="padding:22px 26px 0 26px;">
                <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${MUTED};margin-bottom:8px;">
                  What happens next
                </div>
                <p style="margin:0;font-size:14px;line-height:1.7;color:${INK};">
                  ${esc(d.storeName ?? 'The merchant')} will review your request and confirm availability. You'll get another email as soon as it's accepted — nothing is booked yet.
                </p>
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
