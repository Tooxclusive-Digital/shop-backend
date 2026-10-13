import { esc, renderEmail, storeBrand, PLATFORM_BRAND } from '../layout';
import {
  extractPlainText,
  htmlToText,
  withPlainText,
} from '../layout/plain-text';

describe('renderEmail', () => {
  const render = (overrides = {}) =>
    renderEmail({
      brand: PLATFORM_BRAND,
      title: 'Title',
      preheader: 'Preview text',
      headline: 'Headline',
      blocks: [{ type: 'button', label: 'Go', href: 'https://example.com/go' }],
      ...overrides,
    });

  it('escapes plain string fields', () => {
    const html = render({ headline: '<script>x</script>' });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('skips falsy blocks', () => {
    const html = render({
      blocks: [false, null, '', 0, { type: 'note', html: 'Kept' }],
    });
    expect(extractPlainText(html).text).toContain('Kept');
  });

  it('uses the platform logo and blue for platform mail', () => {
    const html = render();
    expect(html).toContain('https://salescenta.com/salescenta-logo.png');
    expect(html).toContain('bgcolor="#0050a3"');
  });

  it("uses the store's colour, with dark text on a light one", () => {
    const dark = render({
      brand: storeBrand('Ivory Lane', { accent: '#2f5d50' }),
    });
    expect(dark).toContain('bgcolor="#2f5d50"');
    expect(dark).toMatch(/color:#ffffff;text-decoration:none/);

    const light = render({
      brand: storeBrand('Ivory Lane', { accent: '#ffd400' }),
    });
    expect(light).toMatch(/color:#0a1424;text-decoration:none/);
  });

  it('falls back to a neutral button when the store colour is not a hex', () => {
    const html = render({ brand: storeBrand('Ivory Lane', { accent: 'red' }) });
    expect(html).toContain('bgcolor="#0a1424"');
  });

  it('shows the store wordmark when there is no logo', () => {
    const html = render({ brand: storeBrand('Ivory & Co') });
    expect(html).toContain('Ivory &amp; Co');
    expect(html).not.toContain('salescenta-logo.png');
  });
});

describe('plain text', () => {
  it('round-trips the text part through the HTML', () => {
    const html = renderEmail({
      brand: PLATFORM_BRAND,
      title: 'T',
      preheader: 'P',
      headline: 'Your sign-in code',
      blocks: [{ type: 'code', value: '482913' }],
    });
    const { html: clean, text } = extractPlainText(html);
    expect(clean).not.toContain('sc-text:');
    expect(text).toContain('Your sign-in code');
    expect(text).toContain('482913');
  });

  it('withPlainText fills in text for mail built elsewhere', () => {
    const out = withPlainText({
      to: 'a@example.com',
      html: '<p>Hello <a href="https://example.com">there</a></p>',
    });
    expect(out.text).toBe('Hello there (https://example.com)');
  });

  it('withPlainText keeps a text part the caller set', () => {
    const out = withPlainText({ html: '<p>Hi</p>', text: 'Mine' });
    expect(out.text).toBe('Mine');
  });

  it('htmlToText drops the hidden preheader and decodes entities', () => {
    expect(
      htmlToText(
        '<div style="display:none">Preview</div><p>Tom &amp; Jerry&rsquo;s</p>',
      ),
    ).toBe('Tom & Jerry’s');
  });

  it('esc escapes quotes for attributes', () => {
    expect(esc(`"x" 'y'`)).toBe('&quot;x&quot; &#39;y&#39;');
  });
});
