-- Bob, Dec 6 2026: bring The Work You Still Carry (Vol 7) into the $99 founding-year package.
-- Apply to LIVE D1 digital-grandpa-checkout-live ONLY after Bob approves the preview.
-- Files already sit on the droplet (/srv/porch-light-files/v1) and in founding_year_files as product 'work-you-still-carry'.
-- Re-labelling the five buyer files makes every founding-year library (existing and new) list them; no new droplet file is needed.
UPDATE founding_year_files
   SET product = 'founding-year'
 WHERE product = 'work-you-still-carry'
   AND file_key IN ('pl7-epub','pl7-reader-pdf','pl7-large-print-pdf','pl7-workbook-pdf','pl7-cards-pdf');
-- The ten-chapter listening library is not promised in the $99 package: hide its "coming soon" slot.
UPDATE founding_year_files SET active = 0 WHERE file_key = 'pl7-mp3-zip';
