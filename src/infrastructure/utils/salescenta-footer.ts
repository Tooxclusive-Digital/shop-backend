// Shared "Powered by SalesCenta" mark for PDF footers (quotes, invoices).
// Playwright's page.pdf() footerTemplate renders in a separate,
// restricted Chromium context that does not reliably load remote <img>
// src values — a plain URL silently fails there even though it works
// fine in the main document body. Fetching once and inlining as a data
// URI sidesteps that. Cached at module scope so repeated PDF
// generations in the same process don't refetch it.

const SALESCENTA_LOGO_URL =
  'https://cdn.salescenta.com/companies/019f5589-375b-735e-bdf6-c8044b848510/stores/019f558b-5330-703c-a96f-3c8665d78432/media/files/tmp/019f5d9b-f935-704c-977f-d475d86e2958-salescenta-logo.png';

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

/**
 * The footer. With no options it is the centred "Powered by" mark alone,
 * as invoices print it. A quote passes its own text for the left and right
 * (already escaped; Playwright fills `pageNumber` / `totalPages` spans), and
 * the mark sits between them on one line.
 */
export async function buildSalesCentaPoweredByFooter(options?: {
  leftHtml?: string;
  rightHtml?: string;
  /** Match the page's side margins so the footer lines up with the body. */
  sidePadding?: string;
}): Promise<string> {
  const logoDataUri = await getSalesCentaLogoDataUri();

  const mark = `<span style="font-size:10px; color:#94a3b8; vertical-align:middle;">Powered by</span>
      ${
        logoDataUri
          ? `<img src="${logoDataUri}" alt="SalesCenta" style="height:16px; width:auto; vertical-align:middle; margin-left:6px; filter:grayscale(1) opacity(0.55);" />`
          : `<span style="font-size:11px; font-weight:700; color:#94a3b8; vertical-align:middle; margin-left:6px;">SalesCenta</span>`
      }`;

  if (options && (options.leftHtml || options.rightHtml)) {
    const side = options.sidePadding ?? '12mm';
    return `
    <div style="width:100%; box-sizing:border-box; padding:0 ${side}; font-family:'Helvetica', sans-serif;">
      <div style="border-top:1px solid #e2e8f0; margin-bottom:8px;"></div>
      <div style="display:flex; align-items:center; gap:12px; font-size:9px; color:#6b7280;">
        <span style="flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${options.leftHtml ?? ''}</span>
        <span style="flex:none;">${mark}</span>
        <span style="flex:1; min-width:0; text-align:right; white-space:nowrap;">${options.rightHtml ?? ''}</span>
      </div>
    </div>
  `;
  }

  return `
    <div style="width:100%; text-align:center; font-family:'Helvetica', sans-serif;">
      <div style="border-top:1px solid #e2e8f0; width:90%; margin:0 auto 10px;"></div>
      ${mark}
    </div>
  `;
}
