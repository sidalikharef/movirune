ALTER TABLE profiles ADD COLUMN activity_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE viewing_activity (
 profile_id uuid NOT NULL,
 account_id uuid NOT NULL,
 session_key uuid NOT NULL,
 item text NOT NULL,
 media_kind text NOT NULL CHECK(media_kind ~ '^[a-z]{1,16}$'),
 started_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 ended_at timestamptz,
 duration_seconds integer NOT NULL DEFAULT 0 CHECK(duration_seconds BETWEEN 0 AND 172800),
 watched_seconds integer NOT NULL DEFAULT 0 CHECK(watched_seconds BETWEEN 0 AND 172800),
 completed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(profile_id, session_key),
 FOREIGN KEY(account_id, profile_id) REFERENCES profiles(account_id, id) ON DELETE CASCADE,
 CHECK(watched_seconds <= duration_seconds OR duration_seconds = 0)
);

CREATE INDEX viewing_activity_profile_started ON viewing_activity(profile_id, started_at);
CREATE INDEX viewing_activity_account ON viewing_activity(account_id);
