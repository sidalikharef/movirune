-- Short-lived first-party TV authorization. Never store raw device or user codes.
CREATE TABLE device_pairings (
 device_digest bytea PRIMARY KEY CHECK(octet_length(device_digest)=32),
 user_digest bytea NOT NULL UNIQUE CHECK(octet_length(user_digest)=32),
 device text NOT NULL CHECK(char_length(device) BETWEEN 1 AND 80),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 next_poll_at timestamptz NOT NULL DEFAULT now()+interval '5 seconds',
 poll_interval integer NOT NULL DEFAULT 5 CHECK(poll_interval BETWEEN 5 AND 30),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 8),
 account_id uuid REFERENCES accounts ON DELETE CASCADE,
 password_digest bytea CHECK(octet_length(password_digest)=32),
 CHECK((account_id IS NULL)=(password_digest IS NULL))
);
CREATE INDEX device_pairings_expiry ON device_pairings(expires_at);
