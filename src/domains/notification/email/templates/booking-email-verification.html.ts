import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface BookingEmailVerificationTemplateData {
  code: string;
  storeName?: string;
  brand?: EmailBrand;
}

export const bookingEmailVerificationHtml = (
  d: BookingEmailVerificationTemplateData,
): string =>
  renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Your verification code',
    preheader: `Your verification code is ${d.code}. It expires in 10 minutes.`,
    headline: 'Confirm your email',
    intro:
      'Enter this code to confirm your email and carry on with your booking.',
    blocks: [
      { type: 'code', value: d.code },
      {
        type: 'note',
        html: 'The code expires in 10 minutes. If you didn’t ask for it, you can ignore this email.',
      },
    ],
    footerNote: `You’re getting this because someone started a booking with ${esc(d.storeName ?? 'this store')} using this email address.`,
  });
