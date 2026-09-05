export interface SupportAccessConsentTemplateData {
  name: string;
  /** What support said they would do — shown verbatim, so the merchant
   *  approves a specific job rather than a blank cheque. */
  reason: string;
  approveUrl: string;
  denyUrl: string;
}

export const supportAccessConsentHtml = (
  d: SupportAccessConsentTemplateData,
): string => `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Access request</title>
  </head>

  <body style="margin: 0; padding: 0; background-color: #f5f7f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif; color: #0f172a;">

    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: transparent;">
      Our support team is asking for permission to work in your store. Nothing happens unless you approve.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding: 28px 16px">
      <tr>
        <td align="center">
          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #eef2f6; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);">

            <tr>
              <td style="padding: 28px 32px 8px 32px;">
                <h1 style="margin: 0 0 16px 0; font-size: 22px; font-weight: 700; color: #0f172a;">
                  Can we access your store?
                </h1>

                <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                  Hi ${d.name},
                </p>

                <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                  Someone from the SalesCenta team would like permission to work
                  in your store to help you out. Here's what they said they'd do:
                </p>

                <table width="100%" cellpadding="0" cellspacing="0" style="margin: 0 0 20px 0;">
                  <tr>
                    <td style="padding: 14px 16px; background-color: #f8fafc; border-left: 3px solid #4a30e0; border-radius: 4px; font-size: 15px; line-height: 1.6; color: #0f172a;">
                      ${d.reason}
                    </td>
                  </tr>
                </table>

                <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                  Nothing happens unless you approve. If you do, they'll have
                  access for <strong>24 hours</strong> and everything they change
                  is recorded. You can end it at any time from your settings.
                </p>

                <table cellpadding="0" cellspacing="0" style="margin: 0 0 20px 0;">
                  <tr>
                    <td style="padding-right: 12px;">
                      <a href="${d.approveUrl}" style="display: inline-block; padding: 13px 28px; background-color: #4a30e0; color: #ffffff; font-size: 15px; font-weight: 600; text-decoration: none; border-radius: 8px;">
                        Yes, allow access
                      </a>
                    </td>
                    <td>
                      <a href="${d.denyUrl}" style="display: inline-block; padding: 13px 24px; background-color: #ffffff; color: #475569; font-size: 15px; font-weight: 600; text-decoration: none; border: 1px solid #cbd5e1; border-radius: 8px;">
                        No thanks
                      </a>
                    </td>
                  </tr>
                </table>

                <p style="margin: 0 0 8px 0; font-size: 13px; line-height: 1.6; color: #64748b;">
                  This request expires in 7 days. If you weren't expecting it,
                  you can ignore this email or reply and let us know.
                </p>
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
