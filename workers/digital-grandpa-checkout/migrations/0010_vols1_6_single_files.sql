-- Bob, Dec 7 2026 10:02 PM ET: open digital checkout for Volumes 1-6 one at a time ($29.95 Vol 1, $24.95 Vols 2-6).
-- Additive only. The founding-year pl1-* … pl6-* rows are not touched.
-- Three mirror rows per volume (pl<N>s-epub, pl<N>s-reader-pdf, pl<N>s-mp3-zip; product 'pl<N>-single') point at the same
-- droplet files, so a single-volume buyer's library lists exactly that book's EPUB, reader PDF and narration zip,
-- and a library that also holds the founding-year package lists each book once (the worker hides pl[1-7]s-* in that case).
-- Only active founding-year rows are mirrored, so a volume without a narration zip simply gets no narration row.
INSERT OR IGNORE INTO founding_year_files
  (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order, active, product, available)
SELECT 'pl' || book_no || 's-' || substr(file_key, 5), book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order, 1, 'pl' || book_no || '-single', available
  FROM founding_year_files
 WHERE product = 'founding-year' AND active = 1 AND book_no BETWEEN 1 AND 6
   AND file_key IN ('pl1-epub','pl1-reader-pdf','pl1-mp3-zip','pl2-epub','pl2-reader-pdf','pl2-mp3-zip','pl3-epub','pl3-reader-pdf','pl3-mp3-zip',
                    'pl4-epub','pl4-reader-pdf','pl4-mp3-zip','pl5-epub','pl5-reader-pdf','pl5-mp3-zip','pl6-epub','pl6-reader-pdf','pl6-mp3-zip');
