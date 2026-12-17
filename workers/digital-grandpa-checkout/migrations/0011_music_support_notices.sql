-- Tracks the one thank-you and the one owner notice for each support payment.
-- NULL means not sent yet. A retry sends only the notice that is still NULL.
ALTER TABLE music_support_payments ADD COLUMN supporter_notice TEXT;
ALTER TABLE music_support_payments ADD COLUMN owner_notice TEXT;
