export interface FeedbackNotificationPayload {
  companyId: string;
  companyName: string; // ← add
  category: string;
  message: string;
  platform: string;
  submittedAt: string;
}
