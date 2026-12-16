CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE,
 password_hash text NOT NULL,
 verified_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Reserved for a future out-of-band delivery adapter. Never store raw codes.
CREATE TABLE challenges (
 digest bytea PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('verify','recover')),
 expires_at timestamptz NOT NULL,
 UNIQUE(account_id,purpose)
);
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 device text NOT NULL,
 access_hash bytea NOT NULL UNIQUE,
 access_until timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 revoked boolean NOT NULL DEFAULT false,
 UNIQUE(account_id,id)
);
CREATE TABLE refresh_tokens (
 digest bytea PRIMARY KEY,
 session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
 used boolean NOT NULL DEFAULT false
);
CREATE INDEX refresh_session ON refresh_tokens(session_id);
CREATE TABLE profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 name text NOT NULL,
 avatar text NOT NULL,
 pin_hash text NOT NULL DEFAULT '',
 max_age smallint NOT NULL CHECK(max_age BETWEEN 0 AND 21),
 revision bigint NOT NULL DEFAULT 0,
 UNIQUE(account_id,id)
);
CREATE TABLE profile_access (
 account_id uuid NOT NULL,
 session_id uuid NOT NULL,
 profile_id uuid NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 PRIMARY KEY(session_id,profile_id),
 FOREIGN KEY(account_id,session_id) REFERENCES sessions(account_id,id) ON DELETE CASCADE,
 FOREIGN KEY(account_id,profile_id) REFERENCES profiles(account_id,id) ON DELETE CASCADE
);
CREATE INDEX access_profile ON profile_access(profile_id);
-- A compacted changelog. One current row or tombstone per key.
CREATE TABLE entries (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('watchlist','progress','preferences')),
 item text NOT NULL,
 value jsonb,
 revision bigint NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(profile_id,kind,item),
 UNIQUE(profile_id,revision)
);
CREATE INDEX entries_kind ON entries(profile_id,kind,revision);
CREATE TABLE receipts (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 mutation text NOT NULL,
 digest bytea NOT NULL,
 revision bigint NOT NULL,
 PRIMARY KEY(profile_id,mutation)
);
CREATE TABLE profile_addons (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 addon text NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 key_version integer NOT NULL,
 nonce bytea NOT NULL,
 ciphertext bytea NOT NULL,
 PRIMARY KEY(profile_id,addon)
);
