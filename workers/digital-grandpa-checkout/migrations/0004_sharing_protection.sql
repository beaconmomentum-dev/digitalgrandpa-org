-- Sharing protection (staged 2026-11-30; applied to the TEST database only until Bob says go).
-- Additive only: existing rows keep working and the current live worker (v35) ignores the new columns.
--   * per-buyer download limit override (NULL = the worker's DOWNLOAD_LIMIT_PER_FILE, default 5)
--   * richer download log (hashed IP, country, short user agent, outcome)
--   * heavy-use / limit flags for review
ALTER TABLE founding_year_libraries ADD COLUMN download_limit INTEGER;
-- Sharing lock (Bob 2026-11-30): more than 3 networks in 24 h pauses the whole library until support unlocks it.
-- Separate from revoked (revoked = gone for good; locked = paused, buyer told to write support).
ALTER TABLE founding_year_libraries ADD COLUMN locked_at TEXT;
ALTER TABLE founding_year_libraries ADD COLUMN lock_reason TEXT;
ALTER TABLE founding_year_libraries ADD COLUMN unlocked_at TEXT;   -- networks seen before this don't count toward a new lock

ALTER TABLE founding_year_downloads ADD COLUMN ip_hash TEXT;      -- keyed hash of the network (IPv4 /24, IPv6 /48, or the privacy-relay provider), never the raw IP
ALTER TABLE founding_year_downloads ADD COLUMN country TEXT;      -- Cloudflare cf.country
ALTER TABLE founding_year_downloads ADD COLUMN asn INTEGER;       -- Cloudflare cf.asn (internet provider number)
ALTER TABLE founding_year_downloads ADD COLUMN user_agent TEXT;   -- first 160 chars
-- ok = counted download; repeat = same file, same IP within the repeat window (not counted); limit = refused
ALTER TABLE founding_year_downloads ADD COLUMN outcome TEXT NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'repeat', 'limit'));
CREATE INDEX IF NOT EXISTS idx_fy_downloads_token_time ON founding_year_downloads(token, downloaded_at);

CREATE TABLE IF NOT EXISTS founding_year_download_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  email TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('many_ips_24h', 'limit_reached', 'library_locked')),
  flag_day TEXT NOT NULL,              -- YYYY-MM-DD (UTC); at most one flag per buyer, reason and day
  detail TEXT,                         -- e.g. "4 distinct IPs, 9 downloads in 24h" or the file key
  reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (token, reason, flag_day)
);
CREATE INDEX IF NOT EXISTS idx_fy_flags_open ON founding_year_download_flags(reviewed, created_at);

-- Support resets: downloads before a reset don't count toward the limit. file_key '*' = every file.
CREATE TABLE IF NOT EXISTS founding_year_download_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  file_key TEXT NOT NULL,
  note TEXT,
  reset_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_fy_resets_token ON founding_year_download_resets(token, file_key);
