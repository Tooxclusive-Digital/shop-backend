DROP INDEX "bundle_components_bundle_component_unique";--> statement-breakpoint
ALTER TABLE "bundle_components" ADD COLUMN "choice_product_ids" uuid[];--> statement-breakpoint
ALTER TABLE "bundle_components" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "bundle_components" ADD COLUMN "choice_label" text;