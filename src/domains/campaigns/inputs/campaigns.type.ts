/** In the activity log when a scheduled email couldn't start. */
export const SCHEDULED_SEND_FAILED = 'schedule_failed';

export type CreateCampaignInput = {
  storeId: string;
  templateType: 'new_arrival' | 'promotion' | 'newsletter';
  audienceType?: 'all' | 'customers' | 'subscribers';
  subject: string;
  previewText?: string | null;
  contentJson?: string | null;
  channel?: 'email' | 'sms';
};

export type UpdateCampaignInput = Partial<{
  templateType: 'new_arrival' | 'promotion' | 'newsletter';
  audienceType: 'all' | 'customers' | 'subscribers';
  subject: string;
  previewText: string | null;
  contentJson: string | null;
  scheduledAt: string | null;
}>;

export type ListCampaignsInput = {
  storeId: string;
  status?: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';
  search?: string;
  limit?: number;
  offset?: number;
};
