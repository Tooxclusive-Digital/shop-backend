export interface AbandonedCartTemplateData {
  storeName: string;
  customerName?: string | null;
  cartTotal: string;
  currency: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string | null;
  }[];
  recoveryUrl: string;
  abandonedAt?: string | null;
}

export const abandonedCartHtml = (d: AbandonedCartTemplateData): string => `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>You left something behind</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;color:#0f172a;">

    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      Your cart at ${d.storeName} is waiting — complete your order before it's gone.
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 16px">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #eef2f6;box-shadow:0 10px 30px rgba(15,23,42,0.08);">

            <!-- Brand bar -->
            <tr><td style="height:6px;background-color:#00626F"></td></tr>

            <!-- Header -->
            <tr>
              <td style="padding:24px 28px 12px 28px">
                <table width="100%"><tr>
                  <td style="font-size:15px;font-weight:700;color:#0f172a;">${d.storeName}</td>
                  <td align="right" style="font-size:12px;color:#64748b">Cart Reminder</td>
                </tr></table>
              </td>
            </tr>

            <!-- Headline -->
            <tr>
              <td style="padding:4px 28px 20px 28px">
                <div style="font-size:22px;font-weight:700;letter-spacing:-0.3px;line-height:1.3;">
                  You left something behind${d.customerName ? `, ${d.customerName.split(' ')[0]}` : ''}
                </div>
                <div style="margin-top:8px;font-size:13px;color:#64748b;line-height:1.6;">
                  Your cart is saved and ready when you are. Complete your order before items sell out.
                </div>
              </td>
            </tr>

            <!-- Divider -->
            <tr><td style="padding:0 28px"><div style="height:1px;background-color:#f1f5f9"></div></td></tr>

            <!-- Items -->
            <tr>
              <td style="padding:20px 28px 4px 28px">
                <div style="font-size:12px;font-weight:600;color:#94a3b8;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:14px;">Your Cart</div>
                ${d.items
                  .map(
                    (item) => `
                <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:12px;">
                  <tr>
                    <td style="padding-right:12px;vertical-align:middle;width:44px">
                      ${
                        item.imageUrl
                          ? `<img src="${item.imageUrl}" width="44" height="44" style="border-radius:8px;object-fit:cover;display:block;border:1px solid #e2e8f0" alt="${item.name}" />`
                          : `<div style="width:44px;height:44px;border-radius:8px;background-color:#f1f5f9;display:flex;align-items:center;justify-content:center;border:1px solid #e2e8f0"></div>`
                      }
                    </td>
                    <td style="vertical-align:middle">
                      <div style="font-size:13px;font-weight:600;color:#0f172a">${item.name}</div>
                      <div style="font-size:12px;color:#94a3b8;margin-top:2px">Qty: ${item.quantity} · ${item.unitPrice}</div>
                    </td>
                  </tr>
                </table>`,
                  )
                  .join('')}
              </td>
            </tr>

            <!-- Divider -->
            <tr><td style="padding:4px 28px 16px 28px"><div style="height:1px;background-color:#f1f5f9"></div></td></tr>

            <!-- Total -->
            <tr>
              <td style="padding:0 28px 24px 28px">
                <table width="100%"><tr>
                  <td style="font-size:13px;color:#64748b">Cart total</td>
                  <td align="right" style="font-size:16px;font-weight:700;color:#0f172a">${d.cartTotal}</td>
                </tr></table>
              </td>
            </tr>

            <!-- CTA -->
            <tr>
              <td align="center" style="padding:0 28px 32px 28px">
                <a href="${d.recoveryUrl}"
                   style="display:inline-block;background-color:#00626F;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:13px 32px;border-radius:8px;letter-spacing:0.1px;">
                  Complete My Order
                </a>
                <div style="margin-top:14px;font-size:11px;color:#94a3b8">
                  This link expires in 48 hours.
                </div>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="padding:16px 28px 24px 28px;border-top:1px solid #f1f5f9">
                <div style="font-size:11px;color:#94a3b8;line-height:1.6;text-align:center;">
                  You're receiving this because you added items to your cart at ${d.storeName}.<br/>
                  If this wasn't you, you can ignore this email.
                </div>
                <div style="margin-top:10px;text-align:center;">
                  <span style="font-size: 11px; color: #94a3b8; vertical-align: middle;">Powered by</span>
                  <img src="https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png" alt="SalesCenta" style="height:14px; width:auto; vertical-align: middle; margin-left: 6px;" />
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
