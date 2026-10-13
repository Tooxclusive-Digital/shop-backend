/**
 * Plain-text parts for outgoing mail.
 *
 * renderEmail() writes the text version of each email from its spec and
 * tucks it into the HTML as a base64 comment, so templates can keep
 * returning a single string. ResendProvider calls withPlainText() on every
 * send, which lifts the comment back out into the message's `text` field.
 * Mail that isn't built on the layout (campaigns) gets a text part
 * converted from its HTML instead.
 */

const MARKER = /<!--sc-text:([A-Za-z0-9+/=]*)-->/;

export function attachPlainText(html: string, text: string): string {
  const encoded = Buffer.from(text, 'utf8').toString('base64');
  return html.replace('</body>', `<!--sc-text:${encoded}-->\n</body>`);
}

/** Splits a rendered email into its HTML and the text it carried, if any. */
export function extractPlainText(html: string): {
  html: string;
  text: string | null;
} {
  const match = MARKER.exec(html);
  if (!match) return { html, text: null };
  return {
    html: html.replace(MARKER, ''),
    text: Buffer.from(match[1], 'base64').toString('utf8'),
  };
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  middot: '·',
  bull: '•',
  zwnj: '',
  copy: '©',
  times: '×',
  rarr: '→',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      // Zero-width and preheader filler characters carry no text.
      if (n === 847 || n === 8199 || n === 65279 || n === 8204) return '';
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** A readable text version of arbitrary email HTML. */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<(style|script|title)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // The hidden preheader is for the inbox list, not the message.
    .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div>/gi, '');

  s = s.replace(
    /<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, '').trim();
      const url = decodeEntities(href.trim());
      if (!url || url === '#' || /^(mailto|tel):/i.test(url)) return label;
      if (!label || decodeEntities(label) === url) return url;
      return `${label} (${url})`;
    },
  );

  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|h[1-6]|tr|table|li|ul|ol)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '');

  return decodeEntities(s)
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type Sendable = { html?: string; text?: string; [key: string]: unknown };

/** Fills in a send's text part from its HTML when the caller didn't. */
export function withPlainText<T extends Sendable>(
  payload: T,
): T & { text?: string } {
  if (typeof payload.html !== 'string') return payload;
  const { html, text } = extractPlainText(payload.html);
  return {
    ...payload,
    html,
    text: payload.text ?? text ?? htmlToText(html),
  };
}
