-- Household collaboration with explicit sharing. Member viewing history,
-- statistics and private watchlists are intentionally not referenced.
CREATE TABLE households (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 80),
 owner_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX households_owner ON households(owner_id);

CREATE TABLE household_members (
 household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('owner','admin','member')),
 display_name text NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 80),
 joined_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(household_id, account_id)
);
CREATE INDEX household_members_account ON household_members(account_id, joined_at DESC);

CREATE TABLE household_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 code_hash bytea NOT NULL UNIQUE CHECK(octet_length(code_hash) = 32),
 invited_account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('admin','member')),
 created_by uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 accepted_at timestamptz,
 declined_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(num_nonnulls(accepted_at, declined_at, revoked_at) <= 1)
);
CREATE INDEX household_invites_household ON household_invites(household_id, created_at DESC);
CREATE INDEX household_invites_invitee ON household_invites(invited_account_id, expires_at)
 WHERE invited_account_id IS NOT NULL AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL;

CREATE TABLE household_collections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 80),
 kind text NOT NULL DEFAULT 'custom' CHECK(kind IN ('movie_night','family_favorites','weekend_watchlist','anime_club','custom')),
 description text NOT NULL DEFAULT '' CHECK(char_length(description) <= 500),
 created_by uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 revision bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX household_collections_household ON household_collections(household_id, updated_at DESC);

CREATE TABLE household_collection_items (
 collection_id uuid NOT NULL REFERENCES household_collections(id) ON DELETE CASCADE,
 item text NOT NULL CHECK(item ~ '^[A-Za-z0-9][A-Za-z0-9:._-]{0,89}$'),
 position integer NOT NULL CHECK(position BETWEEN 0 AND 10000),
 note text NOT NULL DEFAULT '' CHECK(char_length(note) <= 300),
 added_by uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 note_by uuid REFERENCES accounts(id) ON DELETE SET NULL,
 added_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(collection_id, item)
);
CREATE INDEX household_collection_items_order ON household_collection_items(collection_id, position, item);
