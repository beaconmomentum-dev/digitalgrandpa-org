-- Optional "support the music" payments for The Light Kept Traveling.
-- This is not a book purchase and not a tax-deductible gift.
-- Apply on the checkout D1 database before the support webhook is used.
CREATE TABLE IF NOT EXISTS music_support_payments (
  payment_intent_id TEXT PRIMARY KEY,
  checkout_attempt_id TEXT NOT NULL,
  email TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
