// Shared "Powered by SalesCenta" mark for PDF footers (quotes, invoices).
// Playwright's page.pdf() footerTemplate renders in a separate,
// restricted Chromium context that does not reliably load remote <img>
// src values — a plain URL silently fails there even though it works
// fine in the main document body. Fetching once and inlining as a data
// URI sidesteps that. Cached at module scope so repeated PDF
// generations in the same process don't refetch it.

const SALESCENTA_LOGO_URL =
  'https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png';

let cachedLogoDataUri: string | null = null;

async function getSalesCentaLogoDataUri(): Promise<string | null> {
  if (cachedLogoDataUri) return cachedLogoDataUri;

  try {
    const res = await fetch(SALESCENTA_LOGO_URL);
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') ?? 'image/png';
    const buffer = Buffer.from(await res.arrayBuffer());
    cachedLogoDataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
    return cachedLogoDataUri;
  } catch {
    return null;
  }
}

export async function buildSalesCentaPoweredByFooter(): Promise<string> {
  const logoDataUri = await getSalesCentaLogoDataUri();

  return `
    <div style="width:100%; text-align:center; font-family:'Helvetica', sans-serif;">
      <div style="border-top:1px solid #e2e8f0; width:90%; margin:0 auto 10px;"></div>
      <span style="font-size:10px; color:#94a3b8; vertical-align:middle;">Powered by</span>
      ${
        logoDataUri
          ? `<img src="${logoDataUri}" alt="SalesCenta" style="height:16px; width:auto; vertical-align:middle; margin-left:6px; filter:grayscale(1) opacity(0.55);" />`
          : `<span style="font-size:11px; font-weight:700; color:#94a3b8; vertical-align:middle; margin-left:6px;">SalesCenta</span>`
      }
    </div>
  `;
}
