-- Only public, operator-approved URLs and sanitized declarations.
CREATE TABLE community_addons (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 addon text NOT NULL,
 origin text NOT NULL,
 manifest jsonb NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,addon),
 UNIQUE(profile_id,origin)
);
