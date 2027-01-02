ALTER TABLE sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX sessions_account_active ON sessions(account_id, last_active_at DESC) WHERE NOT revoked;
