-- Profile-isolated recommendation feedback. Titles are bounded opaque TMDB ids.
CREATE TABLE IF NOT EXISTS recommendation_feedback (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 item text NOT NULL CHECK(item ~ '^tmdb:(movie|tv):[1-9][0-9]{0,9}$'),
 signal text NOT NULL CHECK(signal IN ('like','dislike','not_interested','hide')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,item)
);
CREATE INDEX IF NOT EXISTS recommendation_feedback_profile ON recommendation_feedback(profile_id,signal,updated_at DESC);
