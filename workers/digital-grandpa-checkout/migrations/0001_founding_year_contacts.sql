-- One founding-year contact per email. tags is a comma-separated set.
-- Purchase tag: porch-light-founding-year-purchase
-- Failed authorization tag: failed-authorization
CREATE TABLE IF NOT EXISTS founding_year_contacts (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tags TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
