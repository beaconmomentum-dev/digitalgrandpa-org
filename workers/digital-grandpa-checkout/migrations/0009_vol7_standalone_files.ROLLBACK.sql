-- Rollback for 0009: remove the five standalone Vol 7 mirror rows. Founding-year rows are untouched.
DELETE FROM founding_year_files WHERE file_key LIKE 'pl7s-%';
