export type ResendWebhookPayload = {
  type:
    | 'email.sent'
    | 'email.delivered'
    | 'email.opened'
    | 'email.clicked'
    | 'email.bounced'
    | 'email.complained'
    | 'email.unsubscribed';
  data: {
    email_id: string; // resendMessageId
    to: string[];
    click?: { link: string };
  };
};
