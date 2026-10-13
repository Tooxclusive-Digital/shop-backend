import { PLATFORM_BRAND, esc, link, renderEmail } from '../layout';

export interface PasswordResetTemplateData {
  name: string;
  verifyLink: string;
  /** salescenta://reset-password/:token — opens the mobile app directly when tapped from a phone. */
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
      {
        type: 'button',
        label: 'Reset password',
        href: d.appLink ?? d.verifyLink,
        showLink: !d.appLink,
      },
      d.appLink && {
        type: 'note',
        html: `On a computer? ${link('Reset it in your browser instead', d.verifyLink)}.`,
      },
      {
        type: 'note',
        html: 'The link works for 24 hours. If you didn’t ask to reset your password, you can ignore this email and nothing will change.',
      },
    ],
    footerNote:
      'You’re getting this because a password reset was requested for your SalesCenta account.',
  });
