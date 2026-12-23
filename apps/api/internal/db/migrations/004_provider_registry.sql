-- Versioned built-in provider state per profile. User choices override defaults.
CREATE TABLE profile_providers (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 64),
 enabled boolean NOT NULL,
 version integer NOT NULL CHECK (version > 0),
 source text NOT NULL CHECK (source IN ('builtin','community')),
 category text NOT NULL CHECK (length(category) BETWEEN 1 AND 32),
 position integer NOT NULL CHECK (position BETWEEN 0 AND 999),
 removed boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,provider)
);
CREATE INDEX profile_providers_profile ON profile_providers(profile_id,position,provider);
