import { PLATFORM_BRAND, esc, link, renderEmail } from '../layout';

export interface PasswordResetTemplateData {
  name: string;
  verifyLink: string;
  /** salescenta://reset-password/:token. Only opens on a phone with the app installed, so it's the second option. */
  appLink?: string;
}

/** The link lasts 24 hours (password-reset.service). */
export const passwordResetHtml = (d: PasswordResetTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Reset your password',
    preheader: 'Reset your SalesCenta password. The link works for 24 hours.',
    headline: 'Reset your password',
    intro: `Hi ${esc(d.name)}, we got a request to reset the password for your SalesCenta account.`,
    blocks: [
      // The web link leads: it works in any browser, where the app's own
      // scheme does nothing on a computer or a phone without the app, and
      // some mail apps drop it.
      {
        type: 'button',
        label: 'Reset password',
        href: d.verifyLink,
        showLink: true,
      },
      d.appLink && {
        type: 'note',
        html: `Using the SalesCenta app on your phone? ${link('Reset it in the app', d.appLink)}.`,
      },
      {
        type: 'note',
        html: 'The link works for 24 hours. If you didn’t ask to reset your password, you can ignore this email and nothing will change.',
      },
    ],
    footerNote:
      'You’re getting this because a password reset was requested for your SalesCenta account.',
  });
