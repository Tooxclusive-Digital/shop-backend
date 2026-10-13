import { PLATFORM_BRAND, renderEmail } from '../layout';

export interface VerifyLoginTemplateData {
  verificationCode: string;
}

/** Sent when a sign-in needs a code (login-verification.service). */
export const verifyLoginHtml = (d: VerifyLoginTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Your SalesCenta sign-in code',
    preheader: `Your sign-in code is ${d.verificationCode}. It expires in 10 minutes.`,
    headline: 'Your sign-in code',
    intro: 'Enter this code to finish signing in to SalesCenta.',
    blocks: [
      { type: 'code', value: d.verificationCode },
      {
        type: 'note',
        html: 'The code expires in 10 minutes. If you didn’t try to sign in, reset your password straight away.',
      },
      {
        type: 'links',
        links: [
          {
            label: 'Reset your password',
            href: 'https://app.salescenta.com/forgot-password',
          },
        ],
      },
    ],
    footerNote:
      'You’re getting this because someone signed in to your SalesCenta account.',
  });
