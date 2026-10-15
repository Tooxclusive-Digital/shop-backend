-- A deal added with no value typed and no products was saved at a fixed
-- ₦0, so products added to it later never moved its value. Nobody types
-- ₦0 on purpose: every deal fixed at zero goes back to following its
-- products, valued at their total (still zero if it has none).
UPDATE "deals" AS d
SET "value_follows_products" = true,
    "value_minor" = COALESCE(
      (
        SELECT sum(p."quantity" * p."unit_price_minor")
        FROM "deal_products" AS p
        WHERE p."deal_id" = d."id"
      ),
      0
    ),
    "version" = d."version" + 1,
    "updated_at" = now()
WHERE d."value_follows_products" = false
  AND d."value_minor" = 0;
