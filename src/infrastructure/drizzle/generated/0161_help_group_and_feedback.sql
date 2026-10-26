CREATE TABLE "platform_post_feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"post_id" uuid NOT NULL,
	"helpful" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_posts" ADD COLUMN "help_group" varchar(80);--> statement-breakpoint
ALTER TABLE "platform_post_feedback" ADD CONSTRAINT "platform_post_feedback_post_id_platform_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."platform_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_post_feedback_post_idx" ON "platform_post_feedback" USING btree ("post_id","created_at");