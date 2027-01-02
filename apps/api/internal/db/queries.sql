-- name: Authenticate :one
WITH active AS (
 UPDATE sessions SET last_active_at=now()
 WHERE access_hash=$1 AND NOT revoked AND access_until>now() AND expires_at>now()
 RETURNING id, account_id
)
SELECT active.id::text AS session, a.id::text AS account, a.email, (a.verified_at IS NOT NULL)::boolean AS verified
FROM active JOIN accounts a ON a.id=active.account_id;

-- name: Password :one
SELECT id::text AS id, password_hash FROM accounts WHERE email=$1;

-- name: Sessions :many
SELECT id::text AS id, device, expires_at, last_active_at FROM sessions WHERE account_id=sqlc.arg(owner)::text::uuid
AND NOT revoked AND expires_at>now() ORDER BY last_active_at DESC, expires_at DESC;

-- name: Profiles :many
SELECT id::text AS id,name,avatar,max_age,pin_hash<>'' AS locked,system_kind
FROM profiles WHERE account_id=sqlc.arg(owner)::text::uuid ORDER BY name,id;
