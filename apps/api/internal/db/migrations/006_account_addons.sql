-- Account-shared add-on installations with independent profile enablement.
CREATE TABLE account_addons (
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 addon text NOT NULL,
 origin text NOT NULL,
 manifest jsonb NOT NULL,
 installed_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,addon),
 UNIQUE(account_id,origin)
);
CREATE TABLE profile_addon_preferences (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 addon text NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,addon)
);
INSERT INTO account_addons(account_id,addon,origin,manifest,installed_at,checked_at)
SELECT p.account_id,c.addon,c.origin,c.manifest,now(),c.checked_at
FROM community_addons c JOIN profiles p ON p.id=c.profile_id
ON CONFLICT DO NOTHING;
INSERT INTO profile_addon_preferences(profile_id,addon,enabled,updated_at)
SELECT profile_id,addon,enabled,now() FROM community_addons
ON CONFLICT(profile_id,addon) DO UPDATE SET enabled=profile_addon_preferences.enabled OR EXCLUDED.enabled;
