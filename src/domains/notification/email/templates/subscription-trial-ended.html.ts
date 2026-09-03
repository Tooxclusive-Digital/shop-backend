// src/domains/notification/email/templates/subscription-trial-ended.html.ts
export interface SubscriptionTrialEndedTemplateData {
  companyName: string;
  ownerName: string;
  storeUrl?: string | null;
  upgradePlanUrl: string;
}

export const subscriptionTrialEndedHtml = (
  d: SubscriptionTrialEndedTemplateData,
): string => `
<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>Your SalesCenta trial has ended</title>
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
      Your trial has ended — choose a plan to get back into your dashboard.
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
                    Your trial has ended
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
                    <td style="background:#111827; padding: 20px 24px; border-radius:16px 16px 0 0;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#ffffff;">
                        <div style="font-size:24px; font-weight:800; line-height:1.25;">
                          Pick a plan to pick up where you left off
                        </div>
                        <div style="font-size:14px; margin-top:6px; opacity:0.85;">
                          Everything you built is saved and waiting.
                        </div>
                      </div>
                    </td>
                  </tr>

                  <!-- Body -->
                  <tr>
                    <td class="px" style="padding: 24px 24px 8px 24px;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#111827;">
                        <div style="font-size:15px; line-height:1.6;">
                          Hi ${d.ownerName},
                        </div>
                        <div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          The free trial for <strong>${d.companyName}</strong> has now ended, so your
                          dashboard is locked until you choose a plan.
                        </div>
                        <div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          Nothing has been deleted — your products, orders, and customers are exactly
                          as you left them, and they'll be there the moment you subscribe.
                        </div>
                        ${
                          d.storeUrl
                            ? `<div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          Your storefront at <a href="${d.storeUrl}" style="color:#533afd; font-weight:600;">${d.storeUrl.replace(/^https?:\/\//, '')}</a>
                          is still online for your customers to browse.
                        </div>`
                            : ''
                        }
                        <div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          If something wasn't working for you, just reply to this email and tell us —
                          a real person reads every one.
                        </div>
                      </div>
                    </td>
                  </tr>

                  <!-- CTA -->
                  <tr>
                    <td class="px" style="padding: 20px 24px 24px 24px;">
                      <a href="${d.upgradePlanUrl}" class="btn"
                        style="display:inline-block; background:#533afd; color:#ffffff; border-radius:12px;
                        padding:14px 24px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI,
                        Roboto, Helvetica, Arial; font-size:15px; font-weight:700;">
                        Choose a plan &rarr;
                      </a>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>

            <tr><td style="height: 18px;"></td></tr>

            <!-- Footer -->
            <tr>
              <td class="px" style="padding: 0 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:11px; color:#9ca3af; line-height:1.5;">
                  You're receiving this because your SalesCenta trial has ended.
                  If you've already subscribed, please ignore this email.
                </div>
              </td>
            </tr>
            <tr><td style="height: 24px;"></td></tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
