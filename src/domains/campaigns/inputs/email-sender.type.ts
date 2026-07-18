export type UpsertEmailSenderConfigInput = {
  fromEmail: string;
  fromName: string;
  logoUrl?: string | null;
  brandColor?: string | null;
  companyAddress?: string | null;
  socialLinks?: string | null; // ← was socialLinksJson
  footerTagline?: string | null;
};
