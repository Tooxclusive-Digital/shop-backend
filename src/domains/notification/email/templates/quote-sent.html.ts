import { escapeHtml } from 'src/domains/commerce/quote/quote-pdf.service';

export interface QuoteSentTemplateData {
  storeName: string;
  quoteNumber: string;
  customerName: string;
  /** Already formatted with its currency, e.g. "₦2,400,000.00". */
  total: string;
  /** Formatted date the quote is valid until, when it has one. */
  validUntil?: string | null;
  /** The merchant's own note, typed when sending. Plain text. */
  message?: string | null;
  pdfUrl: string;
}

export const quoteSentHtml = (d: QuoteSentTemplateData): string => {
  const store = escapeHtml(d.storeName);
  const quoteNumber = escapeHtml(d.quoteNumber);
  // The merchant's note keeps its line breaks, and nothing else it typed
  // becomes markup.
  const message = d.message?.trim()
    ? escapeHtml(d.message.trim()).replace(/\r?\n/g, '<br />')
    : null;

  return `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Quote ${quoteNumber}</title>
  </head>

  <body style="margin: 0; padding: 0; background-color: #f5f7f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif; color: #0f172a;">

    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: transparent;">
      Your quote ${quoteNumber} from ${store}.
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
                      ${store}
                    </td>
                    <td align="right" valign="middle" style="font-size: 12px; color: #64748b">
                      Quote ${quoteNumber}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Title -->
            <tr>
              <td style="padding: 6px 26px 0 26px">
                <div style="font-size: 20px; font-weight: 700; letter-spacing: -0.2px;">Your quote</div>
                <div style="margin-top: 6px; font-size: 13px; color: #64748b; line-height: 1.6;">
                  Hello ${escapeHtml(d.customerName)}, here is your quote from ${store}. The full quote is attached as a PDF.
                </div>
              </td>
            </tr>
${
  message
    ? `
            <!-- Message -->
            <tr>
              <td style="padding: 16px 26px 0 26px">
                <div style="font-size: 13px; line-height: 1.7; color: #334155; background-color: #f8fafc; border: 1px solid #eef2f6; border-radius: 10px; padding: 14px 16px;">
                  ${message}
                </div>
              </td>
            </tr>
`
    : ''
}
            <!-- Divider -->
            <tr>
              <td style="padding: 18px 26px 0 26px">
                <div style="height: 1px; background-color: #eef2f6"></div>
              </td>
            </tr>

            <!-- Summary -->
            <tr>
              <td style="padding: 18px 26px 0 26px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="border: 1px solid #eef2f6; border-radius: 10px; overflow: hidden;">

                  <tr>
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Quote</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${quoteNumber}</td>
                  </tr>

                  <tr style="border-top: 1px solid #eef2f6; background-color: #f8fafc;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Total</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 700; color: #00626F;">${escapeHtml(d.total)}</td>
                  </tr>
${
  d.validUntil
    ? `
                  <tr style="border-top: 1px solid #eef2f6;">
                    <td style="padding: 12px 16px; font-size: 13px; color: #64748b;">Valid until</td>
                    <td style="padding: 12px 16px; font-size: 13px; font-weight: 600; color: #0f172a;">${escapeHtml(d.validUntil)}</td>
                  </tr>
`
    : ''
}
                </table>
              </td>
            </tr>

            <!-- CTA -->
            <tr>
              <td style="padding: 22px 26px 0 26px;" align="center">
                <a href="${escapeHtml(d.pdfUrl)}" style="display: inline-block; padding: 12px 28px; background-color: #00626F; color: #ffffff; font-size: 13px; font-weight: 600; text-decoration: none; border-radius: 8px;">
                  View quote
                </a>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="padding: 22px 26px 26px 26px; font-size: 13px; line-height: 1.7; color: #334155;">
                <div style="height: 1px; background-color: #eef2f6; margin-bottom: 18px;"></div>
                <p style="margin: 0; font-size: 12px; color: #64748b;">
                  Questions about this quote? Reply to this email and ${store} will get back to you.
                </p>
              </td>
            </tr>

          </table>

          <table width="640" cellpadding="0" cellspacing="0" style="width: 100%; max-width: 640px">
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
};
