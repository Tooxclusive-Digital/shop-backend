// The quote PDF's one layout, for every merchant. Pure functions: the
// service loads the data, this turns it into HTML for Chromium to print.

// Anything typed (by a shopper or a merchant) goes into HTML that a headless
// browser renders on our server, so it is escaped first.
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A line's description, as typed in the quote editor: plain text, where a
 * line starting with "-", "*" or "•" prints as a bullet. Everything is
 * escaped; no markup from the merchant reaches the page.
 */
export function lineDescriptionHtml(text: string | null | undefined): string {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return '';

  let html = '';
  let inList = false;
  for (const line of lines) {
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bullet) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${escapeHtml(bullet[1].trim())}</li>`;
      continue;
    }
    if (inList) {
      html += '</ul>';
      inList = false;
    }
    html += line.trim()
      ? `<div>${escapeHtml(line.trim())}</div>`
      : '<div class="gap"></div>';
  }
  if (inList) html += '</ul>';
  return html;
}

/**
 * The invoice footer note is written in a rich-text editor, so it is HTML;
 * the quote's own footer note is plain text. Either way the quote prints
 * plain lines: tags become line breaks or bullets, and the text is escaped
 * again by the caller.
 */
export function richTextToPlain(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  if (!/<[a-z!/][^>]*>/i.test(text)) return text;
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Today's dark slate header, for anyone who hasn't picked a colour, so
// existing merchants' quotes keep the colour they know.
export const DEFAULT_QUOTE_COLOUR = '#1E293B';

/**
 * The brand colour and what goes with it. A light brand colour (a yellow,
 * a pastel) gets dark text on the table header, and the total stays dark,
 * so nothing prints white on cream.
 */
export function quoteColours(primary: string | null | undefined) {
  let hex = (primary ?? '').trim();
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  if (!/^#[0-9a-f]{6}$/i.test(hex)) hex = DEFAULT_QUOTE_COLOUR;
  hex = hex.toUpperCase();

  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [r, g, b] = channels.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // White on the colour needs at least 3:1 to read as a header.
  const isLight = 1.05 / (luminance + 0.05) < 3;

  const mix = (c: number) => Math.round(255 - (255 - c) * 0.07);
  return {
    brand: hex,
    onBrand: isLight ? '#111827' : '#FFFFFF',
    tint: `rgb(${mix(channels[0])}, ${mix(channels[1])}, ${mix(channels[2])})`,
    accent: isLight ? '#111827' : hex,
  };
}

export type QuotePdfLine = {
  name: string;
  dimensions: string | null;
  description: string | null;
  quantity: number;
  unitPrice: string | null;
  lineTotal: string | null;
};

export type QuotePdfData = {
  number: string;
  date: string;
  validUntil: string | null;
  supplier: {
    name: string;
    address: string;
    email: string;
    phone: string;
    taxId: string;
  };
  customer: {
    name: string;
    companyName: string;
    attention: string;
    address: string;
    email: string;
    phone: string;
    taxId: string;
  };
  logoUrl: string | null;
  bannerUrl: string | null;
  colour: string | null;
  lines: QuotePdfLine[];
  subTotal: string;
  discount: string | null;
  discountLabel: string;
  shipping: string | null;
  adjustment: string | null;
  tax: string | null;
  taxLabel: string;
  total: string;
  taxInclusive: boolean;
  paymentTerms: string | null;
  bank: {
    bankName: string;
    accountName: string;
    accountNumber: string;
    sortCode: string;
  } | null;
  altPayment: { label: string; value: string } | null;
  note: string | null;
  footerNote: string | null;
};

export const QUOTE_PDF_CSS = `
  .q { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 12px; line-height: 1.45; color: #1f2937; }
  .q table { border-collapse: collapse; width: 100%; }
  .q th, .q td { padding: 0; }
  .q .items thead { display: table-header-group; }
  .q .items tr { page-break-inside: avoid; break-inside: avoid; }
  .q .keep { page-break-inside: avoid; break-inside: avoid; }
  .q .label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.8px; color: #6b7280; margin-bottom: 6px; }
  .q .pre { white-space: pre-line; }
  .q .desc { margin-top: 4px; font-size: 11px; color: #4b5563; line-height: 1.55; }
  .q .desc ul { margin: 2px 0; padding-left: 16px; }
  .q .desc li { margin: 0; padding: 0; }
  .q .desc .gap { height: 6px; }
`;

const row = (label: string, value: string, extra = '') =>
  `<div style="display:flex; justify-content:space-between; gap:24px; padding:6px 12px; color:#4b5563;${extra}"><span>${label}</span><span style="color:#111827; white-space:nowrap;">${value}</span></div>`;

/** The quote's body. Amounts arrive formatted; text arrives raw. */
export function renderQuoteHtml(d: QuotePdfData): string {
  const c = quoteColours(d.colour);
  const e = escapeHtml;
  const join = (...parts: string[]) =>
    parts
      .map((p) => p.trim())
      .filter(Boolean)
      .map(e)
      .join(' · ');

  const showLogo = !d.bannerUrl && Boolean(d.logoUrl);
  const supplierContact = join(d.supplier.phone, d.supplier.email);
  const customerContact = join(d.customer.phone, d.customer.email);
  const footerNote = richTextToPlain(d.footerNote);

  const th = (label: string, align: string, width = '') =>
    `<th style="text-align:${align}; padding:9px 12px; font-size:10.5px; font-weight:600; letter-spacing:0.3px; color:${c.onBrand};${width ? ` width:${width};` : ''}">${label}</th>`;

  const lines = d.lines
    .map((l) => {
      const description = lineDescriptionHtml(l.description);
      return `
      <tr style="border-bottom:1px solid #e5e7eb; vertical-align:top;">
        <td style="padding:12px;">
          <div style="font-weight:600; color:#111827;">${e(l.name)}</div>
          ${l.dimensions ? `<div style="margin-top:1px; font-size:10px; color:#6b7280;">${e(l.dimensions)}</div>` : ''}
          ${description ? `<div class="desc">${description}</div>` : ''}
        </td>
        <td style="padding:12px; text-align:right; color:#374151;">${l.unitPrice === null ? '' : l.quantity}</td>
        <td style="padding:12px; text-align:right; color:#374151; white-space:nowrap;">${l.unitPrice ?? ''}</td>
        <td style="padding:12px; text-align:right; font-weight:600; color:#111827; white-space:nowrap;">${l.lineTotal ?? ''}</td>
      </tr>`;
    })
    .join('');

  const terms = d.paymentTerms?.trim()
    ? `<div style="flex:1; min-width:0;">
        <div class="label">Terms</div>
        <div class="pre" style="color:#374151; line-height:1.65;">${e(d.paymentTerms.trim())}</div>
      </div>`
    : '';

  const bank = d.bank?.accountNumber?.trim() ? d.bank : null;
  const alt = d.altPayment?.value?.trim() ? d.altPayment : null;
  const howToPay =
    bank || alt
      ? `<div style="flex:1; min-width:0;">
        <div class="label">How to pay</div>
        <div style="color:#374151; line-height:1.65;">
          ${
            bank
              ? `<div style="font-weight:600; color:#111827;">Bank transfer</div>
          <div>${join(bank.bankName, bank.accountNumber)}</div>
          ${bank.accountName ? `<div>${e(bank.accountName)}</div>` : ''}
          ${bank.sortCode ? `<div>Sort code ${e(bank.sortCode)}</div>` : ''}
          <div style="margin-top:6px;">Use ${e(d.number)} as the reference.</div>`
              : ''
          }
          ${
            alt
              ? `<div style="${bank ? 'margin-top:10px; ' : ''}font-weight:600; color:#111827;">${e(alt.label?.trim() || 'Other ways to pay')}</div>
          <div class="pre">${e(alt.value.trim())}</div>`
              : ''
          }
        </div>
      </div>`
      : '';

  return `
<div class="q">

${
  d.bannerUrl
    ? `<div style="margin-bottom:24px;"><img src="${e(d.bannerUrl)}" style="display:block; width:100%; max-height:180px; object-fit:cover; border-radius:6px;" /></div>`
    : ''
}

<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:24px;">
  <div style="min-width:0;">
    ${
      showLogo
        ? `<img src="${e(d.logoUrl)}" style="display:block; max-height:52px; max-width:200px; object-fit:contain;" />`
        : d.bannerUrl
          ? ''
          : `<div style="font-size:17px; font-weight:700; color:#111827;">${e(d.supplier.name)}</div>`
    }
  </div>
  <div style="text-align:right; flex:none;">
    <div style="font-size:28px; font-weight:700; letter-spacing:4px; color:#111827; line-height:1;">QUOTE</div>
    <div style="margin-top:8px; font-size:13px; font-weight:600; color:#374151;">${e(d.number)}</div>
  </div>
</div>

<div style="margin-top:24px; display:flex; justify-content:space-between; align-items:flex-start; gap:32px;">
  <div style="min-width:0; color:#4b5563; line-height:1.6;">
    <div style="font-weight:600; color:#111827;">${e(d.supplier.name)}</div>
    ${d.supplier.address.trim() ? `<div class="pre">${e(d.supplier.address.trim())}</div>` : ''}
    ${supplierContact ? `<div>${supplierContact}</div>` : ''}
    ${d.supplier.taxId.trim() ? `<div>Tax ID ${e(d.supplier.taxId.trim())}</div>` : ''}
  </div>
  <div class="keep" style="flex:none; min-width:240px; border-radius:8px; padding:14px 16px; background:${c.tint};">
    <div style="display:flex; justify-content:space-between; gap:16px; color:#4b5563;"><span>Quote date</span><span style="color:#111827; font-weight:500;">${e(d.date)}</span></div>
    ${d.validUntil ? `<div style="margin-top:4px; display:flex; justify-content:space-between; gap:16px; color:#4b5563;"><span>Valid until</span><span style="color:#111827; font-weight:500;">${e(d.validUntil)}</span></div>` : ''}
    <div style="margin-top:10px; padding-top:10px; border-top:1px solid rgba(17, 24, 39, 0.12); display:flex; justify-content:space-between; align-items:baseline; gap:16px;">
      <span style="font-weight:600; color:#111827;">Total</span>
      <span style="font-size:20px; font-weight:700; color:${c.accent}; white-space:nowrap;">${d.total}</span>
    </div>
  </div>
</div>

<div style="margin-top:24px; line-height:1.6;">
  <div class="label">Bill to</div>
  <div style="font-weight:600; font-size:13px; color:#111827;">${e(d.customer.name)}</div>
  ${d.customer.companyName.trim() ? `<div style="color:#374151;">${e(d.customer.companyName.trim())}</div>` : ''}
  ${d.customer.attention.trim() ? `<div style="color:#374151;">Attn: ${e(d.customer.attention.trim())}</div>` : ''}
  ${d.customer.address.trim() ? `<div class="pre" style="color:#4b5563;">${e(d.customer.address.trim())}</div>` : ''}
  ${customerContact ? `<div style="color:#4b5563;">${customerContact}</div>` : ''}
  ${d.customer.taxId.trim() ? `<div style="color:#4b5563;">Tax ID ${e(d.customer.taxId.trim())}</div>` : ''}
</div>

<table class="items" style="margin-top:24px;">
  <thead>
    <tr style="background:${c.brand};">
      ${th('Item', 'left')}
      ${th('Qty', 'right', '48px')}
      ${th('Rate', 'right', '112px')}
      ${th('Amount', 'right', '124px')}
    </tr>
  </thead>
  <tbody>${lines}
  </tbody>
</table>

<div class="keep" style="margin-top:18px; display:flex; justify-content:flex-end;">
  <div style="min-width:300px;">
    ${row('Subtotal', d.subTotal)}
    ${d.discount ? row(e(d.discountLabel), `-${d.discount}`) : ''}
    ${d.shipping ? row('Shipping', d.shipping) : ''}
    ${d.adjustment ? row('Adjustment', d.adjustment) : ''}
    ${d.tax ? row(e(d.taxLabel), d.tax) : ''}
    <div style="margin-top:4px; display:flex; justify-content:space-between; align-items:baseline; gap:24px; padding:10px 12px; border-radius:6px; background:${c.tint};">
      <span style="font-weight:700; color:#111827;">Total</span>
      <span style="font-size:16px; font-weight:700; color:${c.accent}; white-space:nowrap;">${d.total}</span>
    </div>
    ${d.taxInclusive ? `<div style="margin-top:6px; text-align:right; font-size:10px; color:#6b7280;">Prices inclusive of tax</div>` : ''}
  </div>
</div>

${terms || howToPay ? `<div class="keep" style="margin-top:32px; display:flex; gap:28px;">${terms}${howToPay}</div>` : ''}

${
  d.note?.trim()
    ? `<div class="keep" style="margin-top:28px;">
  <div class="label">Notes</div>
  <div class="pre" style="color:#4b5563; line-height:1.6;">${e(d.note.trim())}</div>
</div>`
    : ''
}

${
  footerNote
    ? `<div class="keep pre" style="margin-top:32px; padding-top:14px; border-top:1px solid #e5e7eb; text-align:center; font-size:11.5px; font-weight:500; color:#374151;">${e(footerNote)}</div>`
    : ''
}

</div>`.trim();
}
