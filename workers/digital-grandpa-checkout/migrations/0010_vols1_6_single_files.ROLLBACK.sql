-- Rollback for 0010: remove the Volume 1-6 single-purchase mirror rows. Founding-year and Vol 7 rows are untouched.
DELETE FROM founding_year_files WHERE file_key GLOB 'pl[1-6]s-*';
