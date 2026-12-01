-- Anonymous event capture for the public catalog Worker. User-level analytics
-- remain in dealkey-commerce until Better Auth and the private D1 path are ready.
CREATE TABLE IF NOT EXISTS anonymous_analytics_events (
  id TEXT PRIMARY KEY NOT NULL,
  event_name TEXT NOT NULL CHECK (length(event_name) BETWEEN 1 AND 80),
  referral_code TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  properties TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(properties)),
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS anonymous_analytics_events_occurred_at_idx
  ON anonymous_analytics_events (occurred_at);

CREATE INDEX IF NOT EXISTS anonymous_analytics_events_name_occurred_at_idx
  ON anonymous_analytics_events (event_name, occurred_at);
