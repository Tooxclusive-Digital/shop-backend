// src/domains/notification/templates/onboarding.html.ts
// Merchant onboarding drip — shared shell, per-step content.

type Shell = {
  preview: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
};

const wrap = (s: Shell): string => `
<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${s.heading}</title>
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
      ${s.preview}
    </div>

    <table role="presentation" width="100%" style="background:#f6f7f9;">
      <tr>
        <td align="center" style="padding: 24px 12px;">
          <table role="presentation" width="600" class="container" style="width:600px;max-width:600px;">
            <tr>
              <td class="px" style="padding: 8px 24px 14px 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#111827;">
                  <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:24px; width:auto; display:block;" />
                  <div style="font-size:18px; font-weight:700; margin-top:4px;">${s.heading}</div>
                </div>
              </td>
            </tr>

            <tr>
              <td style="background:#ffffff; border:1px solid #e5e7eb; border-radius:16px;">
                <table role="presentation" width="100%">
                  <tr>
                    <td class="px" style="padding: 24px;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#111827; font-size:15px; line-height:1.7;">
                        ${s.bodyHtml}
                      </div>
                      ${
                        s.ctaLabel && s.ctaUrl
                          ? `<a href="${s.ctaUrl}" class="btn"
                        style="display:inline-block; background:#533afd; color:#ffffff; border-radius:12px; margin-top:20px;
                        padding:14px 24px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI,
                        Roboto, Helvetica, Arial; font-size:15px; font-weight:700;">${s.ctaLabel}</a>`
                          : ''
                      }
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr><td style="height: 18px;"></td></tr>

            <tr>
              <td class="px" align="center" style="padding: 0 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:12px; color:#9ca3af; line-height:1.6;">
                  You're receiving this because you created a SalesCenta account.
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

export const onboardingWelcomeHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  wrap({
    preview: `Welcome to SalesCenta, ${d.firstName} — your store is a few steps away.`,
    heading: `Welcome to SalesCenta, ${d.firstName}!`,
    bodyHtml: `
      <p style="margin:0 0 14px 0;">I'm Tyler, and I lead the team building SalesCenta.</p>
      <p style="margin:0 0 14px 0;">We built SalesCenta for retail businesses like yours — your products, orders,
      customers, deliveries, and marketing in one place, made for how business is actually done here.</p>
      <p style="margin:0 0 14px 0;">You're a few steps from a store you can share with customers. Over the next
      few days I'll send you short, practical tips to get the most out of it — no spam, just the useful stuff.</p>
      <p style="margin:0;">Welcome to the family. If you ever need anything, just reply to this email — a real
      person reads it.</p>
      <p style="margin:14px 0 0 0;">— Tyler, SalesCenta</p>
    `,
    ctaLabel: 'Set up your store',
    ctaUrl: d.dashboardUrl,
  });

export const onboardingGettingStartedHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  wrap({
    preview: 'Five quick wins to get your SalesCenta store selling.',
    heading: 'Five quick wins for your first week',
    bodyHtml: `
      <p style="margin:0 0 14px 0;">${d.firstName}, here's where merchants get value fastest:</p>
      <p style="margin:0 0 10px 0;"><strong>1. Add your first products.</strong> Photos, price, stock — done in minutes,
      from your phone or laptop.</p>
      <p style="margin:0 0 10px 0;"><strong>2. Make the storefront yours.</strong> Pick a theme, set your colours and
      logo — your website, not a template that looks like everyone else's.</p>
      <p style="margin:0 0 10px 0;"><strong>3. Set up delivery &amp; pickup.</strong> Delivery zones with your own fees,
      or pickup locations for walk-ins.</p>
      <p style="margin:0 0 10px 0;"><strong>4. Record a sale &amp; send an invoice.</strong> Even WhatsApp and walk-in
      sales belong in your books — invoices and receipts generate themselves.</p>
      <p style="margin:0 0 14px 0;"><strong>5. Share your store link.</strong> Drop it in your Instagram bio and
      WhatsApp status — orders come to you with payment built in.</p>
      <p style="margin:0;">Each one takes minutes, and together they turn SalesCenta from an app into your business's
      engine room.</p>
    `,
    ctaLabel: 'Open your dashboard',
    ctaUrl: d.dashboardUrl,
  });

export const onboardingTipsSupportHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  wrap({
    preview: 'Discounts, campaigns, and where to get help fast.',
    heading: 'Selling more, and getting help when you need it',
    bodyHtml: `
      <p style="margin:0 0 14px 0;">${d.firstName}, once your store is set up, these move the needle:</p>
      <p style="margin:0 0 10px 0;"><strong>Run a promo.</strong> Discount codes with expiry dates and usage limits —
      share the code on your socials and watch it convert.</p>
      <p style="margin:0 0 10px 0;"><strong>Talk to your customers.</strong> Email and SMS campaigns from right inside
      SalesCenta — restock alerts and offers to the people who already buy from you.</p>
      <p style="margin:0 0 14px 0;"><strong>Watch your numbers.</strong> Sales, best sellers, and where your visitors
      come from — it's all on your dashboard, updated live.</p>
      <p style="margin:0 0 14px 0;">And when you need help: reply to any of our emails, or use Help &amp; Support in
      the app — real people, ready to help.</p>
      <p style="margin:0;">— The SalesCenta Team</p>
    `,
    ctaLabel: 'Explore your dashboard',
    ctaUrl: d.dashboardUrl,
  });
