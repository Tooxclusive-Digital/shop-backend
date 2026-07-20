export interface MarketingOptInTemplateData {
  name: string;
  companyName: string;
  confirmLink: string;
  logoUrl?: string | null;
}

export const marketingOptInHtml = (d: MarketingOptInTemplateData): string => `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Confirm you'd like to hear from ${d.companyName}</title>
  </head>

  <body style="margin: 0; padding: 0; background-color: #f5f7f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif; color: #0f172a;">

    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: transparent;">
      Confirm you'd like to receive emails from ${d.companyName}.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding: 28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #eef2f6; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);">

            <tr>
              <td style="height: 6px; background-color: #00626F"></td>
            </tr>

            <tr>
              <td style="padding: 22px 26px 10px 26px">
                ${
                  d.logoUrl
                    ? `<img src="${d.logoUrl}" alt="${d.companyName}" style="max-height: 40px; max-width: 220px; display: block;" />`
                    : `<div style="font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.2px;">${d.companyName}</div>`
                }
              </td>
            </tr>

            <tr>
              <td style="padding: 6px 26px 0 26px">
                <div style="font-size: 20px; font-weight: 700; letter-spacing: -0.2px;">
                  Would you like to hear from us?
                </div>
                <div style="margin-top: 6px; font-size: 13px; color: #64748b; line-height: 1.6;">
                  Hi <strong style="color: #0f172a">${d.name}</strong>,
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding: 18px 26px 0 26px">
                <div style="height: 1px; background-color: #eef2f6"></div>
              </td>
            </tr>

            <tr>
              <td style="padding: 18px 26px 0 26px; font-size: 13px; color: #334155; line-height: 1.7;">
                <p style="margin: 0 0 14px 0">
                  We recently added your details after connecting with you, and wanted to check first — would you like to receive occasional emails from <strong>${d.companyName}</strong>?
                </p>
                <p style="margin: 0">
                  If so, just confirm below. If you don't confirm, we won't send you any marketing emails.
                </p>
              </td>
            </tr>

            <tr>
              <td style="padding: 18px 26px 0 26px" align="center">
                <a href="${d.confirmLink}" style="background-color: #00626F; color: #ffffff; padding: 12px 22px; text-decoration: none; border-radius: 10px; font-weight: 700; font-size: 14px; display: inline-block;">
                  Yes, keep me updated
                </a>
                <div style="margin-top: 10px; font-size: 12px; color: #64748b; line-height: 1.6;">
                  If the button doesn't work, copy and paste this link into your browser:<br />
                  <span style="word-break: break-all; color: #00626F">${d.confirmLink}</span>
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding: 22px 26px 26px 26px; font-size: 13px; line-height: 1.7; color: #334155;">
                <div style="height: 1px; background-color: #eef2f6; margin-bottom: 18px;"></div>
                <p style="margin: 0">
                  Best regards,<br />
                  <strong>${d.companyName}</strong>
                </p>
              </td>
            </tr>

          </table>

          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px">
            <tr>
              <td style="padding: 14px 6px 0 6px; text-align: center; font-size: 12px; color: #94a3b8;">
                You're receiving this because we have your contact details on file. This is a one-time confirmation request, not a marketing email.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
