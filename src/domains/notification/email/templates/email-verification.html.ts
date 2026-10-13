import { PLATFORM_BRAND, renderEmail } from '../layout';

export interface EmailVerificationTemplateData {
  companyName: string;
  verificationCode: string;
}

const VERIFY_URL = 'https://app.salescenta.com/verify-email';

/** Sent at sign-up to confirm the account's email address. */
export const emailVerificationHtml = (
  d: EmailVerificationTemplateData,
): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Confirm your email',
    preheader: `Your SalesCenta verification code is ${d.verificationCode}.`,
    headline: 'Confirm your email',
    intro:
      'Welcome to SalesCenta. Enter this code on the verification page to finish setting up your account.',
    blocks: [
      { type: 'code', value: d.verificationCode },
      {
        type: 'button',
        label: 'Open the verification page',
        href: VERIFY_URL,
        showLink: true,
      },
      {
        type: 'note',
        html: 'If you didn’t sign up for SalesCenta, you can ignore this email.',
      },
    ],
    footerNote:
      'You’re getting this because this email address was used to create a SalesCenta account.',
  });
