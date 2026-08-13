-- ============================================================================
-- Bulk-create the 14 room-section categories referenced by
-- client/src/themes/lsahome/rooms/data/room-pages.ts's curatedSections.
--
-- These are a curation layer, NOT a replacement for a product's real
-- merchandising category — a bed frame product should be tagged into both
-- its real "Bed Frames" category AND "bedroom-bed-frames" if you want it
-- to show on the Bedroom room page. Tagging is done via the existing
-- multi-select category picker on the product edit screen (categories
-- are many-to-many via product_categories — confirmed earlier this
-- session).
--
-- All 14 are top-level (parent_id NULL) — they don't need to nest under
-- anything, they're just tags.
--
-- IDs are pre-generated UUIDv7 (this project's convention — Postgres has
-- no built-in UUIDv7 generator, and the app layer's defaultId()/uuidv7()
-- is JS-side only, so raw SQL can't call it — hardcoded here instead of
-- gen_random_uuid(), which would produce UUIDv4).
--
-- Run this manually against the DB (psql or your DB client). Not executed
-- by any script — review before running.
--
-- Once these exist and have products tagged in, flip USE_DEMO_PRODUCTS to
-- false in client/src/app/(pages)/rooms/[slug]/page.tsx so the Room pages
-- read real data via listCollectionProducts() instead of the demo catalog.
-- ============================================================================

INSERT INTO categories (
  id, company_id, store_id, parent_id, name, slug, description,
  after_content_html, meta_title, meta_description, position, is_active,
  created_at, updated_at
)
VALUES
  -- Bedroom
  ('019ffbd3-fb10-7c47-aa03-697a17cf3ae3', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bedroom — Bed Frames', 'bedroom-bed-frames', NULL, NULL, NULL, NULL, 1, true, now(), now()),
  ('019ffbd3-fb12-713e-a1a0-46ae5de5830a', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bedroom — Bedding', 'bedroom-bedding', NULL, NULL, NULL, NULL, 2, true, now(), now()),
  ('019ffbd3-fb15-7986-a082-cf91e6988bbd', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bedroom — Duvets & Pillows', 'bedroom-duvets-pillows', NULL, NULL, NULL, NULL, 3, true, now(), now()),
  ('019ffbd3-fb17-7ec3-a4f6-596b1824fe46', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bedroom — Protectors', 'bedroom-protectors', NULL, NULL, NULL, NULL, 4, true, now(), now()),

  -- Bathroom
  ('019ffbd3-fb1a-749a-a613-67b3b1de3150', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bathroom — Towels', 'bathroom-towels', NULL, NULL, NULL, NULL, 5, true, now(), now()),
  ('019ffbd3-fb1c-7562-80dd-35958a268654', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bathroom — Bathrobes', 'bathroom-bathrobes', NULL, NULL, NULL, NULL, 6, true, now(), now()),
  ('019ffbd3-fb1f-70ab-9bd8-ab7f43af929e', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bathroom — Mats & Rugs', 'bathroom-mats-rugs', NULL, NULL, NULL, NULL, 7, true, now(), now()),
  ('019ffbd3-fb21-7d0a-aa76-60eec2cdeb8d', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Bathroom — Accessories', 'bathroom-accessories', NULL, NULL, NULL, NULL, 8, true, now(), now()),

  -- Kitchen
  ('019ffbd3-fb24-73dc-8341-fad72ae99b10', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Kitchen — Table Linens', 'kitchen-table-linens', NULL, NULL, NULL, NULL, 9, true, now(), now()),
  ('019ffbd3-fb26-7eff-b9e0-0dbb38163683', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Kitchen — Storage', 'kitchen-storage', NULL, NULL, NULL, NULL, 10, true, now(), now()),
  ('019ffbd3-fb29-7cd5-8b96-0672e15455a2', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Kitchen — Fragrance', 'kitchen-fragrance', NULL, NULL, NULL, NULL, 11, true, now(), now()),

  -- Living Room
  ('019ffbd3-fb2c-7af2-b26e-13a8b7ed0f91', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Living Room — Throws & Cushions', 'living-room-throws-cushions', NULL, NULL, NULL, NULL, 12, true, now(), now()),
  ('019ffbd3-fb2e-7d13-a0c9-1edd237c9e03', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Living Room — Storage', 'living-room-storage', NULL, NULL, NULL, NULL, 13, true, now(), now()),
  ('019ffbd3-fb31-7dc8-8da5-e92f0a8ebe1e', '019bbc22-ee74-7bfa-a6af-0a801a3d2e24', '019efeca-7959-715e-9402-a26caf90cde0', NULL, 'Living Room — Fragrance', 'living-room-fragrance', NULL, NULL, NULL, NULL, 14, true, now(), now())

ON CONFLICT (company_id, store_id, slug) DO NOTHING;

-- Verify
SELECT slug, name, position FROM categories
WHERE store_id = '019efeca-7959-715e-9402-a26caf90cde0'
  AND slug IN (
    'bedroom-bed-frames', 'bedroom-bedding', 'bedroom-duvets-pillows', 'bedroom-protectors',
    'bathroom-towels', 'bathroom-bathrobes', 'bathroom-mats-rugs', 'bathroom-accessories',
    'kitchen-table-linens', 'kitchen-storage', 'kitchen-fragrance',
    'living-room-throws-cushions', 'living-room-storage', 'living-room-fragrance'
  )
ORDER BY position;
