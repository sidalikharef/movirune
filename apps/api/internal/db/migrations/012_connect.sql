-- Account-scoped remote control and cross-device Connect foundation.
-- No media URLs, provider credentials or arbitrary commands are stored here.
CREATE TABLE connect_preferences (
 session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 account_id uuid NOT NULL,
 remote_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX connect_preferences_account ON connect_preferences(account_id);

CREATE TABLE connect_presence (
 session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 account_id uuid NOT NULL,
 profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
 capabilities jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(octet_length(capabilities::text) <= 4096),
 playback jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(octet_length(playback::text) <= 8192),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '20 seconds'
);
CREATE INDEX connect_presence_account ON connect_presence(account_id, expires_at DESC);
CREATE INDEX connect_presence_expiry ON connect_presence(expires_at);

CREATE TABLE connect_controllers (
 device_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 controller_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 account_id uuid NOT NULL,
 attached_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds',
 PRIMARY KEY(device_session_id, controller_session_id),
 CHECK(device_session_id <> controller_session_id)
);
CREATE INDEX connect_controllers_device ON connect_controllers(device_session_id, expires_at DESC);
CREATE INDEX connect_controllers_controller ON connect_controllers(controller_session_id, expires_at DESC);

CREATE TABLE connect_controller_sequences (
 device_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 controller_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 last_sequence bigint NOT NULL CHECK(last_sequence > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(device_session_id, controller_session_id)
);

CREATE TABLE connect_commands (
 device_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 command_id text NOT NULL CHECK(command_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
 controller_session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 account_id uuid NOT NULL,
 sequence bigint NOT NULL CHECK(sequence > 0),
 type text NOT NULL CHECK(type IN ('play','pause','resume','stop','seek','volume','mute','next_episode','previous_episode','audio_track','subtitle_track')),
 payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(octet_length(payload::text) <= 2048),
 digest bytea NOT NULL CHECK(octet_length(digest) = 32),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','delivered','completed','failed','expired','cancelled')),
 error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,
 acked_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '15 seconds',
 PRIMARY KEY(device_session_id, command_id)
);
CREATE INDEX connect_commands_pending ON connect_commands(device_session_id, created_at) WHERE status = 'pending';
CREATE INDEX connect_commands_controller ON connect_commands(controller_session_id, created_at DESC);
CREATE INDEX connect_commands_expiry ON connect_commands(expires_at);
