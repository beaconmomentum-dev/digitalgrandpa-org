-- Insert The Work You Still Carry ($297) catalog. Run only AFTER the
-- product-filtering worker is deployed. If these rows are active under v35,
-- founding-year libraries would list them.
INSERT OR IGNORE INTO founding_year_files
  (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, sort_order, product, available, active)
VALUES
  ('pl7-epub', 7, 'The Work You Still Carry', 'epub',
   'EPUB (phones, tablets, e-readers)',
   'v1/PL7_The_Work_You_Still_Carry.epub', 'PL7_The_Work_You_Still_Carry.epub',
   'application/epub+zip', 1174087, 71, 'work-you-still-carry', 1, 1),
  ('pl7-reader-pdf', 7, 'The Work You Still Carry', 'reader_pdf',
   'Reader PDF (designed visual edition)',
   'v1/PL7_The_Work_You_Still_Carry_reader.pdf', 'PL7_The_Work_You_Still_Carry_reader.pdf',
   'application/pdf', 657045, 72, 'work-you-still-carry', 1, 1),
  ('pl7-large-print-pdf', 7, 'The Work You Still Carry', 'reader_pdf',
   'Accessible large-print PDF',
   'v1/PL7_The_Work_You_Still_Carry_accessible_large_print.pdf', 'PL7_The_Work_You_Still_Carry_accessible_large_print.pdf',
   'application/pdf', 616211, 73, 'work-you-still-carry', 1, 1),
  ('pl7-workbook-pdf', 7, 'The Work You Still Carry', 'reader_pdf',
   'Reflections workbook (fillable PDF)',
   'v1/PL7_The_Work_You_Still_Carry_Reflections_Workbook_fillable.pdf', 'PL7_The_Work_You_Still_Carry_Reflections_Workbook_fillable.pdf',
   'application/pdf', 513010, 74, 'work-you-still-carry', 1, 1),
  ('pl7-cards-pdf', 7, 'The Work You Still Carry', 'reader_pdf',
   'Dignity and Choice cards (printable PDF)',
   'v1/PL7_The_Work_You_Still_Carry_Dignity_and_Choice_Cards_printable.pdf', 'PL7_The_Work_You_Still_Carry_Dignity_and_Choice_Cards_printable.pdf',
   'application/pdf', 86065, 75, 'work-you-still-carry', 1, 1),
  ('pl7-mp3-zip', 7, 'The Work You Still Carry', 'mp3',
   'Ten-chapter listening library (coming soon)',
   NULL, NULL, NULL, NULL, 76, 'work-you-still-carry', 0, 1);
