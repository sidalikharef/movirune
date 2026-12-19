-- Favorites and collections sync kinds plus permanent system Kids profile.
ALTER TABLE entries DROP CONSTRAINT IF EXISTS entries_kind_check;
ALTER TABLE entries ADD CONSTRAINT entries_kind_check CHECK(kind IN ('watchlist','favorite','collection','progress','preferences'));

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS system_kind text NOT NULL DEFAULT '';
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_system_kind_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_system_kind_check CHECK(system_kind IN ('','kids'));
CREATE UNIQUE INDEX IF NOT EXISTS profiles_system_kids ON profiles(account_id) WHERE system_kind='kids';

INSERT INTO profiles(account_id,name,avatar,pin_hash,max_age,system_kind)
SELECT a.id, 'Kids', 'kids-owl', '', 7, 'kids'
FROM accounts a
WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.account_id=a.id AND p.system_kind='kids');
