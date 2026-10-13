import { extractPlainText } from '../layout/plain-text';
import { EMAIL_FIXTURES } from './email-fixtures';

describe('email templates', () => {
  const rendered = Object.entries(EMAIL_FIXTURES).map(
    ([name, render]) => [name, extractPlainText(render())] as const,
  );

  it.each(rendered)(
    '%s renders without leftover placeholders',
    (_name, { html, text }) => {
      for (const out of [html, text ?? '']) {
        expect(out).not.toMatch(
          /\bundefined\b|\bNaN\b|\[object Object\]|>null</,
        );
      }
    },
  );

  it.each(rendered)(
    '%s carries no CentaHR branding or old assets',
    (_name, { html }) => {
      expect(html).not.toMatch(/CentaHR|centa-hr\.s3|#00626f/i);
    },
  );

  it.each(rendered)(
    '%s has a preview text and a plain-text part',
    (_name, { html, text }) => {
      expect(html).toMatch(/<div style="display:none[^"]*">[^<]{10,}/);
      expect(text && text.length).toBeGreaterThan(40);
      expect(text).not.toMatch(/<[a-z][^>]*>/i);
    },
  );

  it('store mail is signed off by the store, platform mail by SalesCenta', () => {
    const store = extractPlainText(EMAIL_FIXTURES.bookingConfirmed()).text!;
    expect(store).toContain('Ivory Lane · 12 Admiralty Way, Lekki, Lagos');
    expect(store).toContain('Sent with SalesCenta');

    const platform = extractPlainText(EMAIL_FIXTURES.verifyLogin()).text!;
    expect(platform).toContain('SalesCenta · Help centre');
    expect(platform).not.toContain('Sent with SalesCenta');
  });

  it('the sign-in code email says how long the code lasts', () => {
    const { html, text } = extractPlainText(EMAIL_FIXTURES.verifyLogin());
    expect(html).toContain('482913');
    expect(text).toContain('expires in 10 minutes');
  });

  it('the password reset says 24 hours everywhere', () => {
    const { html } = extractPlainText(EMAIL_FIXTURES.passwordReset());
    expect(html).toContain('24 hours');
    expect(html).not.toMatch(/1 hour\b/);
  });

  it('the credits email never mentions SMS', () => {
    for (const name of ['lowCredit', 'lowCreditDepleted']) {
      expect(EMAIL_FIXTURES[name]()).not.toMatch(/\bSMS\b/);
    }
  });
});
