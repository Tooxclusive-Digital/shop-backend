import { PLATFORM_BRAND, esc, renderEmail } from '../layout';

export interface InvitationTemplateData {
  name: string;
  companyName: string;
  verifyLink: string;
}

export const invitationHtml = (d: InvitationTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: `Join ${d.companyName} on SalesCenta`,
    preheader: `You've been invited to join ${d.companyName} on SalesCenta. Set up your account to get started.`,
    headline: `Join ${d.companyName} on SalesCenta`,
    intro: `Hi ${esc(d.name)}, you’ve been invited to work in ${esc(d.companyName)}’s SalesCenta account. Set up your account to sign in. What you can see and do depends on the role you’ve been given.`,
    blocks: [
      {
        type: 'button',
        label: 'Set up my account',
        href: d.verifyLink,
        showLink: true,
      },
      {
        type: 'note',
        html: `Questions about your access? Ask the person at ${esc(d.companyName)} who invited you.`,
      },
    ],
    footerNote: `You’re getting this because someone at ${esc(d.companyName)} invited you to SalesCenta.`,
  });
