// src/domains/notification/templates/subscription-past-due.html.ts
export interface SubscriptionPastDueTemplateData {
  companyName: string;
  ownerName: string;
  planName: string;
  fixPaymentUrl: string;
  daysUntilExpiry: number;
}

/**
 * Enterprise pays by transfer against an invoice; every other plan
 * self-serves through Paystack. Same email, different action.
 */
const ENTERPRISE_PLAN_NAME = 'Enterprise';

export const subscriptionPastDueHtml = (
  d: SubscriptionPastDueTemplateData,
): string => `
<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>Payment failed — action required</title>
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
      Payment failed. Your account will be suspended in ${d.daysUntilExpiry} day${d.daysUntilExpiry === 1 ? '' : 's'} unless this is resolved.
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
                    Payment failed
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
                    <td style="background:#dc2626; padding: 20px 24px; border-radius:16px 16px 0 0;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#ffffff;">
                        <div style="font-size:22px; font-weight:800; line-height:1.2;">
                          Action required
                        </div>
                        <div style="font-size:14px; margin-top:6px; opacity:0.85;">
                          Your account will be suspended in ${d.daysUntilExpiry} day${d.daysUntilExpiry === 1 ? '' : 's'} if this is not resolved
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
                          Your payment for the <strong>${d.planName}</strong> plan on <strong>${d.companyName}</strong> failed.
                        </div>
                        <div style="font-size:15px; line-height:1.6; margin-top:12px;">
                          Update your billing details now. You have <strong>${d.daysUntilExpiry} day${d.daysUntilExpiry === 1 ? '' : 's'}</strong> before access is suspended.
                        </div>
                      </div>
                    </td>
                  </tr>

                  <!-- CTA -->
                  <tr>
                    <td class="px" style="padding: 20px 24px 8px 24px;">
                      <a href="${d.fixPaymentUrl}" class="btn"
                        style="display:inline-block; background:#dc2626; color:#ffffff; border-radius:12px;
                        padding:14px 24px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI,
                        Roboto, Helvetica, Arial; font-size:15px; font-weight:700;">
                        Pay now
                      </a>
                    </td>
                  </tr>

                  <!-- Download the invoice -->
                  <tr>
                    <td class="px" style="padding: 16px 24px 24px 24px;">
                      <div style="background:#fef2f2; border:1px solid #fecaca; border-radius:10px; padding:18px 20px;">
                        <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:12px; font-weight:700; color:#b91c1c; text-transform:uppercase; letter-spacing:0.06em; margin-bottom:10px;">
                          ${d.planName === ENTERPRISE_PLAN_NAME ? 'Your invoice' : 'Renew your subscription'}
                        </div>
                        <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:14px; color:#111827; line-height:1.6; margin-bottom:14px;">
                          ${
                            d.planName === ENTERPRISE_PLAN_NAME
                              ? 'Download your invoice from Billing &amp; Subscription. It carries the payment details, our TIN and the VAT breakdown your finance team needs.'
                              : 'Renew from Billing &amp; Subscription to restore your account.'
                          }
                        </div>
                        <a href="${d.fixPaymentUrl}" style="display:inline-block; background:#b91c1c; color:#ffffff; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:14px; font-weight:600; text-decoration:none; padding:10px 18px; border-radius:8px;">${d.planName === ENTERPRISE_PLAN_NAME ? 'Download invoice' : 'Renew now'}</a>
                      </div>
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
                  This is an automated notice regarding your SalesCenta subscription. Payment must be resolved before the deadline above to keep your account active.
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
