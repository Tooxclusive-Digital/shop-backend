ALTER TABLE "payment_links" ADD COLUMN "reference" varchar(32) NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_links_reference_uq" ON "payment_links" USING btree ("reference");