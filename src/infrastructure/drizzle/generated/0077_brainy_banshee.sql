CREATE TYPE "public"."platform_post_category" AS ENUM('how_to', 'feature_update', 'testimonial');--> statement-breakpoint
CREATE TYPE "public"."platform_post_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "admin_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"name" varchar(160) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" varchar(220) NOT NULL,
	"slug" varchar(240) NOT NULL,
	"excerpt" varchar(400),
	"cover_image_url" text,
	"body" text NOT NULL,
	"category" "platform_post_category" NOT NULL,
	"status" "platform_post_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"seo_title" varchar(70),
	"seo_description" varchar(160),
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_posts" ADD CONSTRAINT "platform_posts_author_id_admin_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_users_email_uq" ON "admin_users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_posts_slug_uq" ON "platform_posts" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "platform_posts_status_published_idx" ON "platform_posts" USING btree ("status","published_at");--> statement-breakpoint
CREATE INDEX "platform_posts_category_idx" ON "platform_posts" USING btree ("category","published_at");--> statement-breakpoint
CREATE INDEX "platform_posts_author_idx" ON "platform_posts" USING btree ("author_id");