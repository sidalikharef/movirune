-- Cross-device playback handoff. Only bounded playback intent is transferred;
-- provider credentials and source URLs are never part of this table.
CREATE TABLE connect_handoffs (
 id text PRIMARY KEY CHECK(id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 initiator_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 source_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 target_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 intent jsonb NOT NULL CHECK(octet_length(intent::text) <= 4096),
 digest bytea NOT NULL CHECK(octet_length(digest) = 32),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','failed','started','expired','cancelled')),
 error text,
 target_checkpoint_revision bigint CHECK(target_checkpoint_revision IS NULL OR target_checkpoint_revision >= 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 responded_at timestamptz,
 started_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '60 seconds',
 CHECK(source_session_id <> target_session_id)
);
CREATE INDEX connect_handoffs_target ON connect_handoffs(target_session_id, status, created_at);
CREATE INDEX connect_handoffs_source ON connect_handoffs(source_session_id, updated_at DESC);
CREATE INDEX connect_handoffs_expiry ON connect_handoffs(expires_at);
