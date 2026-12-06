// CommonJS module (export =); the backend has no esModuleInterop.
import sanitizeHtml = require('sanitize-html');
import { campaignLink, type LinkContext } from './campaign-links';

/**
 * Rich text from the builder, cleaned for an email: only the tags the
 * editor makes, links checked and tagged, nothing that runs or loads.
 */
export function cleanCampaignText(
  html: string,
  ctx: LinkContext & { linkColor: string },
): string {
  return sanitizeHtml(html ?? '', {
    allowedTags: [
      'p',
      'br',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'a',
      'h1',
      'h2',
      'h3',
      'ul',
      'ol',
      'li',
      'span',
    ],
    allowedAttributes: {
      a: ['href', 'target', 'style'],
      '*': ['style'],
    },
    // Alignment and text colour from the editor, and colour on links.
    // The editor writes hex, but reads colours back as rgb() when a saved
    // email is opened again.
    allowedStyles: {
      '*': {
        'text-align': [/^(left|right|center)$/],
        color: [
          /^#[0-9a-f]{3,6}$/i,
          /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i,
        ],
        'text-decoration': [/^(underline|none)$/],
      },
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    transformTags: {
      b: 'strong',
      i: 'em',
      // A link that isn't one keeps its words, as plain text.
      a: (_tagName, attribs): sanitizeHtml.Tag => {
        const href = campaignLink(attribs.href ?? '', ctx);
        if (!href) return { tagName: 'span', attribs: {} };
        return {
          tagName: 'a',
          attribs: {
            href,
            target: '_blank',
            style: `color:${ctx.linkColor};text-decoration:underline;`,
          },
        };
      },
    },
  }).trim();
}

/** Plain text for an attribute or a text node. */
export function escapeHtml(value: string): string {
  return (value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
