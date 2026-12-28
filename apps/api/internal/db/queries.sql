-- name: Authenticate :one
SELECT s.id::text AS session, a.id::text AS account, a.email, (a.verified_at IS NOT NULL)::boolean AS verified
FROM sessions s JOIN accounts a ON a.id=s.account_id
WHERE s.access_hash=$1 AND NOT s.revoked AND s.access_until>now() AND s.expires_at>now();

-- name: Password :one
SELECT id::text AS id, password_hash FROM accounts WHERE email=$1;

-- name: Sessions :many
SELECT id::text AS id, device, expires_at FROM sessions WHERE account_id=sqlc.arg(owner)::text::uuid
AND NOT revoked AND expires_at>now() ORDER BY expires_at DESC;

-- name: Profiles :many
SELECT id::text AS id,name,avatar,max_age,pin_hash<>'' AS locked,system_kind
FROM profiles WHERE account_id=sqlc.arg(owner)::text::uuid ORDER BY name,id;
