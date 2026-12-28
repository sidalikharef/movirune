-- Non-secret installation state is separate from the credential vault.
CREATE TABLE discovery_addons (
 profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
 addon text NOT NULL CHECK (addon='tvmaze'),
 enabled boolean NOT NULL,
 PRIMARY KEY(profile_id,addon)
);
