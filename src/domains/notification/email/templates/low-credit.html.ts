// src/domains/notification/templates/low-credit.html.ts
export interface LowCreditTemplateData {
  companyName: string;
  ownerName: string;
  balance: number;
  depleted: boolean;
  topUpUrl: string;
}

export const lowCreditHtml = (d: LowCreditTemplateData): string => `
<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${d.depleted ? 'You are out of credits' : 'Your credit balance is running low'}</title>
    <style>
      html, body { margin: 0 !important; padding: 0 !important; }
      table { border-spacing: 0 !important; border-collapse: collapse !important; margin: 0 auto !important; }
      a { text-decoration: none; }
      @media screen and (max-width: 600px) {
        .container { width: 100% !important; }
        .px { padding-left: 16px !important; padding-right: 16px !important; }
        .btn { width: 100% !important; text-align: center !important; }
      }
    </style>
  </head>
  <body style="background:#f6f7f9;">
    <div style="display:none;font-size:1px;color:#f6f7f9;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">
      ${
        d.depleted
          ? `${d.companyName} has run out of credits — emails, SMS, and API calls are paused until you top up.`
          : `${d.companyName} has ${d.balance} credit${d.balance === 1 ? '' : 's'} left. Top up before sends and API calls stop.`
      }
    </div>

    <table role="presentation" width="100%" style="background:#f6f7f9;">
      <tr>
        <td align="center" style="padding: 24px 12px;">
          <table role="presentation" width="600" class="container" style="width:600px;max-width:600px;">

            <!-- Header -->
            <tr>
              <td class="px" style="padding: 8px 24px 14px 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#111827;">
                  <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:24px; width:auto; display:block;" />
                  <div style="font-size:18px; font-weight:700; margin-top:4px;">
                    ${d.depleted ? 'You are out of credits' : 'Credit balance running low'}
                  </div>
                </div>
              </td>
            </tr>

            <!-- Card -->
            <tr>
              <td style="background:#ffffff; border:1px solid #e5e7eb; border-radius:16px; overflow:hidden;">
                <table role="presentation" width="100%">

                  <!-- Banner -->
                  <tr>
                    <td style="background:${d.depleted ? '#dc2626' : '#d97706'}; padding: 20px 24px; border-radius:16px 16px 0 0;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#ffffff;">
                        <div style="font-size:22px; font-weight:800; line-height:1.2;">
                          ${d.depleted ? '0 credits remaining' : `${d.balance} credit${d.balance === 1 ? '' : 's'} remaining`}
                        </div>
                        <div style="font-size:14px; margin-top:6px; opacity:0.85;">
                          ${
                            d.depleted
                              ? 'Email, SMS, and API integrations are paused until you top up'
                              : 'Top up soon to keep email, SMS, and API integrations running'
                          }
                        </div>
                      </div>
                    </td>
                  </tr>

                  <!-- Body -->
                  <tr>
                    <td class="px" style="padding: 24px 24px 8px 24px;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#111827;">
                        <div style="font-size:15px; line-height:1.6;">
                          ${d.ownerName},
                        </div>
                        <div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          ${
                            d.depleted
                              ? `<strong>${d.companyName}</strong> has used up its credit balance. Campaign emails, SMS, and connected API integrations (like chat assistants) will fail until credits are added.`
                              : `<strong>${d.companyName}</strong> is down to <strong>${d.balance} credit${d.balance === 1 ? '' : 's'}</strong>. Credits power your campaign emails, SMS, and connected API integrations — when they run out, those stop working.`
                          }
                        </div>
                      </div>
                    </td>
                  </tr>

                  <!-- CTA -->
                  <tr>
                    <td class="px" style="padding: 20px 24px 24px 24px;">
                      <a href="${d.topUpUrl}" class="btn"
                        style="display:inline-block; background:${d.depleted ? '#dc2626' : '#d97706'}; color:#ffffff; border-radius:12px;
                        padding:14px 24px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI,
                        Roboto, Helvetica, Arial; font-size:15px; font-weight:700;">
                        Top up credits
                      </a>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>

            <tr><td style="height: 18px;"></td></tr>

            <!-- Footer -->
            <tr>
              <td class="px" align="center" style="padding: 0 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:12px; color:#9ca3af; line-height:1.6;">
                  You're receiving this because you manage billing for ${d.companyName} on SalesCenta.
                </div>
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
