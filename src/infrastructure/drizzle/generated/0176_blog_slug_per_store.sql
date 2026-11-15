DROP INDEX "blog_posts_slug_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "blog_posts_store_slug_uq" ON "blog_posts" USING btree ("store_id","slug");