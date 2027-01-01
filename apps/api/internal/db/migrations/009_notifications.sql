-- Profile-scoped smart notification preferences and deduplicated in-app inbox.
CREATE TABLE IF NOT EXISTS notification_preferences (
 profile_id uuid PRIMARY KEY REFERENCES profiles ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT true,
 new_episodes boolean NOT NULL DEFAULT true,
 upcoming_movies boolean NOT NULL DEFAULT true,
 quiet_start smallint CHECK(quiet_start BETWEEN 0 AND 23),
 quiet_end smallint CHECK(quiet_end BETWEEN 0 AND 23),
 utc_offset_minutes smallint NOT NULL DEFAULT 0 CHECK(utc_offset_minutes BETWEEN -840 AND 840),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((quiet_start IS NULL) = (quiet_end IS NULL))
);
CREATE TABLE IF NOT EXISTS notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('new_episode','season_premiere','upcoming_movie','watchlist_release','security','app_update')),
 item text NOT NULL CHECK(char_length(item) BETWEEN 1 AND 160),
 media_id text CHECK(media_id IS NULL OR media_id ~ '^tmdb:(movie|tv):[1-9][0-9]{0,9}$'),
 release_date date NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(octet_length(payload::text) <= 4096),
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 dismissed_at timestamptz,
 UNIQUE(profile_id,kind,item,release_date)
);
CREATE INDEX IF NOT EXISTS notifications_profile ON notifications(profile_id,dismissed_at,release_date,created_at DESC);
