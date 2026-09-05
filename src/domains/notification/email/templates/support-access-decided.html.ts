export interface SupportAccessDecidedTemplateData {
  /** The support operator who made the request. */
  name: string;
  merchantName: string;
  storeName: string;
  reason: string;
  approved: boolean;
  /** Only set when approved — when the 24-hour window closes. */
  expiresAt?: string;
}

export const supportAccessDecidedHtml = (
  d: SupportAccessDecidedTemplateData,
): string => `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${d.approved ? 'Access approved' : 'Request declined'}</title>
  </head>

  <body style="margin: 0; padding: 0; background-color: #f5f7f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif; color: #0f172a;">

    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: transparent;">
      ${d.merchantName} ${d.approved ? 'approved' : 'declined'} your request to work in ${d.storeName}.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding: 28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #eef2f6;">

            <tr>
              <td style="padding: 28px 32px;">
                <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0f172a;">
                  ${d.approved ? `${d.merchantName} approved your request` : `${d.merchantName} declined your request`}
                </h1>

                <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                  Hi ${d.name}, this was your request for <strong>${d.storeName}</strong>:
                </p>

                <table width="100%" cellpadding="0" cellspacing="0" style="margin: 0 0 20px 0;">
                  <tr>
                    <td style="padding: 14px 16px; background-color: #f8fafc; border-left: 3px solid #00626F; border-radius: 4px; font-size: 15px; line-height: 1.6; color: #0f172a;">
                      ${d.reason}
                    </td>
                  </tr>
                </table>

                ${
                  d.approved
                    ? `<p style="margin: 0 0 8px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                         You can work in their store until <strong>${d.expiresAt}</strong>. Everything you change is recorded against your name, and they can end it at any time.
                       </p>`
                    : `<p style="margin: 0 0 8px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                         No access was granted. If you still need to help, reach out to them directly before asking again.
                       </p>`
                }
              </td>
            </tr>

            <tr>
              <td style="padding: 20px 32px 28px 32px; border-top: 1px solid #eef2f6;">
                <p style="margin: 0; font-size: 13px; line-height: 1.6; color: #94a3b8;">
                  SalesCenta
                </p>
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
