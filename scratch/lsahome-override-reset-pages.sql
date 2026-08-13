-- ============================================================================
-- One-time cleanup for LSA Home's store (019efeca-7959-715e-9402-a26caf90cde0):
-- reset the stale pages/theme/ui/seo/header/footer snapshot on both
-- storefront_overrides rows (draft + published) that predates the theme
-- switch to "lsahome".
--
-- Root cause (fixed going forward in storefront-override.service.ts's
-- upsertOverride): switching a store's theme_id never used to reset the
-- override's pages/theme/ui/seo/header/footer — so these rows still carry
-- a snapshot seeded from the OLD (modave/default) theme, including a
-- "productTabs" section that was never part of lsahome. Because
-- pages.home.sections is an array and arrays replace wholesale in the
-- merge, that stale array has been permanently shadowing
-- storefront_themes.pages.home.sections (the lsahome theme's real
-- sections) ever since.
--
-- This resets pages/theme/ui/seo/header/footer to '{}' on both rows so the
-- lsahome theme's own values (from storefront_themes, key='lsahome') flow
-- through cleanly again — exactly what the code fix now does automatically
-- on any future theme switch.
--
-- Run manually; review before running.
-- ============================================================================

UPDATE storefront_overrides
SET
  theme = '{}'::jsonb,
  ui = '{}'::jsonb,
  seo = '{}'::jsonb,
  header = '{}'::jsonb,
  footer = '{}'::jsonb,
  pages = '{}'::jsonb,
  updated_at = now()
WHERE store_id = '019efeca-7959-715e-9402-a26caf90cde0'
  AND status IN ('draft', 'published');

-- Verify — should show '{}' for all six columns on both rows:
SELECT id, status, theme, ui, seo, header, footer, pages
FROM storefront_overrides
WHERE store_id = '019efeca-7959-715e-9402-a26caf90cde0';

-- ============================================================================
-- Cache note: as with the theme-row edits, this is a raw SQL write and
-- won't trigger cache.bumpCompanyVersion the way the admin API's
-- upsertOverride call does. Restart the backend process (clears in-memory
-- cache) or wait out the ~5 minute TTL for this to show live.
-- ============================================================================
