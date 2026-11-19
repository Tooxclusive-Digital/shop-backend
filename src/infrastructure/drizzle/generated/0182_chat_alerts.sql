ALTER TABLE "conversations" ADD COLUMN "alert_emailed_at" timestamp;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "quiet_reply_at" timestamp;