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
        .px { padding-left: 20px !important; padding-right: 20px !important; }
        .btn { width: 100% !important; text-align: center !important; }
        .hero-px { padding-left: 28px !important; padding-right: 28px !important; }
      }
    </style>
  </head>
  <body style="background:#f0f1f5;">
    <div style="display:none;font-size:1px;color:#f0f1f5;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">
      ${s.preview}
    </div>

    <table role="presentation" width="100%" style="background:#f0f1f5;">
      <tr>
        <td align="center" style="padding: 40px 12px;">
          <table role="presentation" width="600" class="container" style="width:600px;max-width:600px;">

            <!-- Hero header -->
            <tr>
              <td class="hero-px" style="background:linear-gradient(135deg, #00626F 0%, #008FA2 55%, #00B3CA 100%); border-radius:20px 20px 0 0; padding: 36px 40px 32px 40px;">
                <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:22px; width:auto; display:block; filter:brightness(0) invert(1); opacity:0.95;" />
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:26px; line-height:1.3; font-weight:800; letter-spacing:-0.3px; color:#ffffff; margin-top:18px;">
                  ${s.heading}
                </div>
              </td>
            </tr>

            <!-- Body card -->
            <tr>
              <td style="background:#ffffff; border:1px solid #e9e9f2; border-top:none; border-radius:0 0 20px 20px; box-shadow: 0 16px 40px rgba(76, 49, 224, 0.08);">
                <table role="presentation" width="100%">
                  <tr>
                    <td class="px" style="padding: 36px 40px 32px 40px;">
                      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color:#1f2230; font-size:15.5px; line-height:1.75;">
                        ${s.bodyHtml}
                      </div>
                      ${
                        s.ctaLabel && s.ctaUrl
                          ? `<a href="${s.ctaUrl}" class="btn"
                        style="display:inline-block; background:linear-gradient(135deg, #00626F 0%, #008FA2 100%); color:#ffffff; border-radius:12px; margin-top:26px;
                        padding:15px 30px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI,
                        Roboto, Helvetica, Arial; font-size:15px; font-weight:700; box-shadow: 0 8px 20px rgba(83, 58, 253, 0.28);">${s.ctaLabel} &rarr;</a>`
                          : ''
                      }
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr><td style="height: 28px;"></td></tr>

            <tr>
              <td class="px" align="center" style="padding: 0 24px;">
                <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:12px; color:#9497a8; line-height:1.6;">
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
      <p style="margin:0 0 20px 0;">Your account is live right now, and there's real work you can get done in the
      next few minutes:</p>

      <table role="presentation" width="100%" style="margin:0 0 20px 0;">
        <tr>
          <td style="padding:0 0 14px 0; vertical-align:top; width:34px;">
            <div style="width:26px; height:26px; border-radius:8px; background:#E0FBFF; color:#00626F; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:13px; font-weight:800; text-align:center; line-height:26px;">1</div>
          </td>
          <td style="padding:0 0 14px 0; vertical-align:top;">
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:15px; font-weight:700; color:#1f2230;">Add your first product</div>
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:14px; color:#5a5d70; line-height:1.6; margin-top:2px;">A photo, a price, a stock count — that's it. Under two minutes from your phone.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:0 0 14px 0; vertical-align:top; width:34px;">
            <div style="width:26px; height:26px; border-radius:8px; background:#E0FBFF; color:#00626F; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:13px; font-weight:800; text-align:center; line-height:26px;">2</div>
          </td>
          <td style="padding:0 0 14px 0; vertical-align:top;">
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:15px; font-weight:700; color:#1f2230;">Make the storefront yours</div>
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:14px; color:#5a5d70; line-height:1.6; margin-top:2px;">Pick a theme, drop in your logo and colours — a real website, not a template everyone recognises.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:0; vertical-align:top; width:34px;">
            <div style="width:26px; height:26px; border-radius:8px; background:#E0FBFF; color:#00626F; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:13px; font-weight:800; text-align:center; line-height:26px;">3</div>
          </td>
          <td style="padding:0; vertical-align:top;">
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:15px; font-weight:700; color:#1f2230;">Share your store link</div>
            <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; font-size:14px; color:#5a5d70; line-height:1.6; margin-top:2px;">Drop it in your Instagram bio or WhatsApp status — orders start coming in with payment built right in.</div>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 14px 0;">In a couple of days I'll send one short email with a few more things worth
      setting up, and that's it.</p>
      <p style="margin:0;">Welcome to the family. If you ever need anything, just reply to this email — a real
      person reads it.</p>
      <p style="margin:14px 0 0 0;">— Tyler, SalesCenta</p>
    `,
    ctaLabel: 'Set up your store',
    ctaUrl: d.dashboardUrl,
  });

/**
 * The one follow-up, two days after signup, sent only to merchants who
 * haven't added a product yet. The welcome already covers products, the
 * storefront and the store link, so this carries what it doesn't.
 */
export const onboardingGettingStartedHtml = (d: {
  firstName: string;
  dashboardUrl: string;
}) =>
  wrap({
    preview: 'A few things worth setting up this week, and where to get help.',
    heading: 'A few things worth setting up this week',
    bodyHtml: `
      <p style="margin:0 0 14px 0;">${d.firstName}, once your first products are in, these make the biggest
      difference:</p>
      <p style="margin:0 0 10px 0;"><strong>Set up delivery &amp; pickup.</strong> Delivery zones with your own fees,
      or pickup for walk-ins.</p>
      <p style="margin:0 0 10px 0;"><strong>Record sales &amp; send invoices.</strong> WhatsApp and walk-in sales
      belong in your books too, and invoices and receipts generate themselves.</p>
      <p style="margin:0 0 10px 0;"><strong>Run a promo.</strong> Discount codes with expiry dates and usage limits,
      shared on your socials.</p>
      <p style="margin:0 0 14px 0;"><strong>Watch your numbers.</strong> Sales and best sellers, live on your
      dashboard.</p>
      <p style="margin:0 0 14px 0;">Stuck on anything? Reply to this email or use Help &amp; Support in the app.
      A real person answers.</p>
      <p style="margin:0;">— Tyler, SalesCenta</p>
    `,
    ctaLabel: 'Open your dashboard',
    ctaUrl: d.dashboardUrl,
  });
