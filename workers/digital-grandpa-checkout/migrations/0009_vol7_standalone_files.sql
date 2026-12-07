-- Bob, Dec 7 2026: sell The Work You Still Carry (Vol 7) as a $49 digital purchase, alongside the $99 founding-year package.
-- Additive only. The five pl7-* rows (product 'founding-year', folded by 0008) are not touched.
-- Five mirror rows (pl7s-*, product 'work-you-still-carry') point at the same droplet files, so a $49 buyer's library lists
-- exactly the five Vol 7 files, and a library holding both products lists them once (the worker hides pl7s-* in that case).
-- The ten-chapter listening slot (pl7-mp3-zip) stays inactive: no audio is promised with the $49 purchase.
INSERT OR IGNORE INTO founding_year_files
  (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order, active, product, available)
SELECT 'pl7s-' || substr(file_key, 5), book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order, 1, 'work-you-still-carry', available
  FROM founding_year_files
 WHERE file_key IN ('pl7-epub', 'pl7-reader-pdf', 'pl7-large-print-pdf', 'pl7-workbook-pdf', 'pl7-cards-pdf');
