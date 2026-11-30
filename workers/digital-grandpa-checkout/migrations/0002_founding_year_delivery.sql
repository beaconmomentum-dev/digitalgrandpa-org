-- Founding-year delivery (staged 2026-11-30; not applied to any live database).
-- Files: droplet folder /srv/porch-light-files/v1/ (object_key = path under /srv/porch-light-files).
-- One private library page per buyer email. Files are listed from founding_year_files,
-- so narrations and music added later appear on the same page without re-sending anything.

CREATE TABLE IF NOT EXISTS founding_year_libraries (
  email TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS founding_year_entitlements (
  payment_intent_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  event_id TEXT NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'skipped', 'failed')),
  email_sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_fy_entitlements_email ON founding_year_entitlements(email);

CREATE TABLE IF NOT EXISTS founding_year_files (
  file_key TEXT PRIMARY KEY,
  book_no INTEGER NOT NULL,
  book_title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('epub', 'reader_pdf', 'mp3', 'music_link')),
  label TEXT NOT NULL,
  object_key TEXT,
  download_name TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  external_url TEXT,
  sort_order INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS founding_year_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  file_key TEXT NOT NULL,
  downloaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_fy_downloads_token ON founding_year_downloads(token, file_key);

-- The 12 launch files (sizes from /workspace/porch-light/FINAL-BUYER, 2026-11-30 00:29-00:31 ET build).
INSERT OR IGNORE INTO founding_year_files (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, sort_order) VALUES
 ('pl1-epub', 1, 'The Storm Navigator’s Guide', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL1_Storm_Navigators_Guide.epub', 'PL1_Storm_Navigators_Guide.epub', 'application/epub+zip', 13236914, 11),
 ('pl1-reader-pdf', 1, 'The Storm Navigator’s Guide', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL1_Storm_Navigators_Guide_reader.pdf', 'PL1_Storm_Navigators_Guide_reader.pdf', 'application/pdf', 7312732, 12),
 ('pl2-epub', 2, 'Turn the Page', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL2_Turn_the_Page.epub', 'PL2_Turn_the_Page.epub', 'application/epub+zip', 7127627, 21),
 ('pl2-reader-pdf', 2, 'Turn the Page', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL2_Turn_the_Page_reader.pdf', 'PL2_Turn_the_Page_reader.pdf', 'application/pdf', 4197963, 22),
 ('pl3-epub', 3, 'It’s the Little Things', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL3_Its_the_Little_Things.epub', 'PL3_Its_the_Little_Things.epub', 'application/epub+zip', 6521753, 31),
 ('pl3-reader-pdf', 3, 'It’s the Little Things', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL3_Its_the_Little_Things_reader.pdf', 'PL3_Its_the_Little_Things_reader.pdf', 'application/pdf', 3755381, 32),
 ('pl4-epub', 4, 'Decisive Action', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL4_Decisive_Action.epub', 'PL4_Decisive_Action.epub', 'application/epub+zip', 7023374, 41),
 ('pl4-reader-pdf', 4, 'Decisive Action', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL4_Decisive_Action_reader.pdf', 'PL4_Decisive_Action_reader.pdf', 'application/pdf', 3879952, 42),
 ('pl5-epub', 5, 'Digital Focus', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL5_Digital_Focus.epub', 'PL5_Digital_Focus.epub', 'application/epub+zip', 5737943, 51),
 ('pl5-reader-pdf', 5, 'Digital Focus', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL5_Digital_Focus_reader.pdf', 'PL5_Digital_Focus_reader.pdf', 'application/pdf', 3546941, 52),
 ('pl6-epub', 6, 'Circle of Influence', 'epub', 'EPUB (phones, tablets, e-readers)', 'v1/PL6_Circle_of_Influence.epub', 'PL6_Circle_of_Influence.epub', 'application/epub+zip', 7250928, 61),
 ('pl6-reader-pdf', 6, 'Circle of Influence', 'reader_pdf', 'Reader PDF (print-friendly)', 'v1/PL6_Circle_of_Influence_reader.pdf', 'PL6_Circle_of_Influence_reader.pdf', 'application/pdf', 3594860, 62);

-- Later (do not run now): narration rows, e.g.
-- INSERT INTO founding_year_files (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, sort_order)
--   VALUES ('pl1-mp3', 1, 'The Storm Navigator’s Guide', 'mp3', 'MP3 narration (read by Bob)', 'v1/PL1_Storm_Navigators_Guide.mp3', 'PL1_Storm_Navigators_Guide.mp3', 'audio/mpeg', NULL, 13);
-- Music (Dec 23): kind 'music_link' with external_url set to the Spotify / Apple Music page.
