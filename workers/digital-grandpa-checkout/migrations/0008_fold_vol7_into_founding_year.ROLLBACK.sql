-- Rollback for 0008: put the five Vol 7 files back under the standalone product and restore the coming-soon slot.
UPDATE founding_year_files
   SET product = 'work-you-still-carry'
 WHERE file_key IN ('pl7-epub','pl7-reader-pdf','pl7-large-print-pdf','pl7-workbook-pdf','pl7-cards-pdf');
UPDATE founding_year_files SET active = 1 WHERE file_key = 'pl7-mp3-zip';
