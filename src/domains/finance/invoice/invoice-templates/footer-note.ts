import Handlebars from 'handlebars';
import sanitizeHtml = require('sanitize-html');

/** What a note on an invoice may keep from the settings editor. */
const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
];

/**
 * The store's note (Settings › Invoice template), ready for a template.
 *
 * The settings editor saves the note as HTML, "<p>…</p>", and an untouched
 * one as "<p></p>". Templates print it with {{branding.footerNote}}, which
 * escapes HTML, so the tags showed on the PDF as text. This returns:
 * - '' when the note has no words, so {{#if branding.footerNote}} hides it;
 * - otherwise the note cleaned to a few formatting tags, as a SafeString,
 *   so {{ }} and {{{ }}} both print it as formatting, not tags.
 * A plain-text note keeps its line breaks.
 */
export function footerNoteForRender(raw: unknown): Handlebars.SafeString | '' {
  if (typeof raw !== 'string') return '';
  const clean = sanitizeHtml(raw, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {},
  }).trim();
  const words = sanitizeHtml(clean, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;|\s+/g, ' ')
    .trim();
  if (!words) return '';
  const html = /<[a-z]/i.test(clean) ? clean : clean.replace(/\n/g, '<br/>');
  return new Handlebars.SafeString(html);
}
