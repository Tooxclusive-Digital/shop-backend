export interface BookingRequestAdminTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  guestEmail: string;
  guestPhone?: string | null;
  priceMinor: number | null;
  currency: string;
  addons?: { name: string; priceMinor: number; response?: string }[];
  customerNote?: string | null;
  storeName?: string;
  scheduleUrl?: string;
  timezone?: string | null;
  /** True when this booking is awaiting the merchant's accept/decline decision. */
  requiresApproval?: boolean;
}

const formatMoney = (amountMinor: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
    amountMinor / 100,
  );

export const bookingRequestAdminHtml = (
  d: BookingRequestAdminTemplateData,
): string => `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>New Booking</title>
  </head>

  <body style="margin: 0; padding: 0; background-color: #f5f7f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif; color: #0f172a;">

    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: transparent;">
      ${
        d.requiresApproval
          ? `${d.guestName} requested ${d.serviceName} — accept or decline to notify them.`
          : `${d.guestName} booked ${d.serviceName} — confirmed, nothing to approve.`
      }
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding: 28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #eef2f6; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);">

            <!-- Brand bar -->
            <tr>
              <td style="height: 6px; background-color: #00626F"></td>
            </tr>

            <!-- Header -->
            <tr>
              <td style="padding: 22px 26px 10px 26px">
                <table width="100%">
                  <tr>
                    <td align="left" valign="middle" style="font-size: 15px; font-weight: 700; color: #0f172a;">
                      ${d.storeName ?? 'Store'}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Title -->
            <tr>
              <td style="padding: 6px 26px 0 26px">
                <div style="font-size: 20px; font-weight: 700; letter-spacing: -0.2px;">${d.requiresApproval ? 'New Booking Request' : 'New Booking'}</div>
                <div style="margin-top: 6px; font-size: 13px; color: #64748b; line-height: 1.6;">
                  ${
                    d.requiresApproval
                      ? `${d.guestName} requested ${d.serviceName}. The slot is held for them — accept to confirm and take payment, or decline to release it.`
                      : `${d.guestName} booked ${d.serviceName}. The slot is confirmed and blocked out on your calendar — nothing to approve.`
                  }
                </div>
              </td>
            </tr>

            <!-- Divider -->
            <tr>
              <td style="padding: 18px 26px 0 26px">
                <div style="height: 1px; background-color: #eef2f6"></div>
              </td>
            </tr>

            <!-- Booking Details -->
            <tr>
              <td style="padding: 18px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="border: 1px solid #eef2f6; border-radius: 10px; overflow: hidden;">

                  <tr>
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Service</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${d.serviceName}</td>
                  </tr>

                  <tr style="border-top: 1px solid #eef2f6; background-color: #f8fafc;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Date &amp; Time</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 700; color: #00626F;">${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: d.timezone || undefined }).format(new Date(d.startAt))}</td>
                  </tr>

                  ${
                    d.priceMinor
                      ? `
                  <tr style="border-top: 1px solid #eef2f6;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Price</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${formatMoney(d.priceMinor, d.currency)}</td>
                  </tr>`
                      : ''
                  }

                  ${
                    d.addons?.length
                      ? `
                  <tr style="border-top: 1px solid #eef2f6; background-color: #f8fafc;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b; vertical-align: top;">Add-ons</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">
                      ${d.addons
                        .map(
                          (a) =>
                            `${a.name} (${formatMoney(a.priceMinor, d.currency)})${a.response ? ` &mdash; ${a.response}` : ''}`,
                        )
                        .join('<br />')}
                    </td>
                  </tr>`
                      : ''
                  }

                  <tr style="border-top: 1px solid #eef2f6;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Guest</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${d.guestName}</td>
                  </tr>

                  <tr style="border-top: 1px solid #eef2f6; background-color: #f8fafc;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Email</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${d.guestEmail}</td>
                  </tr>

                  ${
                    d.guestPhone
                      ? `
                  <tr style="border-top: 1px solid #eef2f6;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Phone</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${d.guestPhone}</td>
                  </tr>`
                      : ''
                  }

                  ${
                    d.customerNote
                      ? `
                  <tr style="border-top: 1px solid #eef2f6; background-color: #f8fafc;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b; vertical-align: top;">Note</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${d.customerNote}</td>
                  </tr>`
                      : ''
                  }

                </table>
              </td>
            </tr>

            <!-- CTA -->
            ${
              d.scheduleUrl
                ? `
            <tr>
              <td style="padding: 22px 26px 0 26px;" align="center">
                <a href="${d.scheduleUrl}" style="display: inline-block; padding: 12px 28px; background-color: #00626F; color: #ffffff; font-size: 13px; font-weight: 600; text-decoration: none; border-radius: 8px;">
                  ${d.requiresApproval ? 'Review request' : 'View in dashboard'}
                </a>
              </td>
            </tr>`
                : ''
            }

            <!-- Footer -->
            <tr>
              <td style="padding: 22px 26px 26px 26px; font-size: 13px; line-height: 1.7; color: #334155;">
                <div style="height: 1px; background-color: #eef2f6; margin-bottom: 18px;"></div>
                <p style="margin: 0; font-size: 12px; color: #64748b;">
                  ${
                    d.requiresApproval
                      ? "This request holds the slot temporarily. The guest has been told you'll confirm shortly — accept or decline from your dashboard before the hold expires."
                      : "This booking is confirmed and the slot is blocked out — the guest has already been sent a confirmation email. Arrange payment with them directly, and cancel or reschedule from your dashboard if you can't make it."
                  }
                </p>
              </td>
            </tr>

          </table>

          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px">
            <tr>
              <td style="padding: 14px 6px 0 6px; text-align: center; font-size: 12px; color: #94a3b8;">
                This email was sent automatically. Please do not reply unless you have a question.
              </td>
            </tr>
            <tr>
              <td style="padding: 10px 6px 0 6px; text-align: center;">
                <span style="font-size: 11px; color: #94a3b8; vertical-align: middle;">Powered by</span>
                <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:14px; width:auto; vertical-align: middle; margin-left: 6px;" />
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
