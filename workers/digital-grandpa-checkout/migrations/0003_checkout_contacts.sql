-- One contact per email for The Work You Still Carry ($297) path.
-- HighLevel course enrollment is retired; failed authorizations are tagged here.
CREATE TABLE IF NOT EXISTS checkout_contacts (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tags TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
