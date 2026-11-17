ALTER TABLE "agent_logs" ADD COLUMN "handover_kind" text;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD COLUMN "resolved_at" timestamp;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD COLUMN "resolved_by" uuid;