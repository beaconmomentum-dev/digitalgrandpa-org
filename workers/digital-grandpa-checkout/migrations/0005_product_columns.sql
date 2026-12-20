-- Additive and safe to run while live v35 is still serving.
-- Existing rows default to product 'founding-year' and available=1, so the
-- current worker (SELECT ... WHERE active = 1) is unchanged.
-- Do not insert Vol 7 files until the product-filtering worker is deployed.
ALTER TABLE founding_year_files ADD COLUMN product TEXT NOT NULL DEFAULT 'founding-year';
ALTER TABLE founding_year_files ADD COLUMN available INTEGER NOT NULL DEFAULT 1;
ALTER TABLE founding_year_entitlements ADD COLUMN product TEXT NOT NULL DEFAULT 'founding-year';
CREATE INDEX IF NOT EXISTS idx_fy_files_product ON founding_year_files(product, active);
CREATE INDEX IF NOT EXISTS idx_fy_entitlements_product ON founding_year_entitlements(email, product);
