package httpapi

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
	"golang.org/x/crypto/argon2"
	"net/http"
	"net/mail"
	"strings"
	"unicode"
)

// Bound simultaneous memory-hard operations independently from connection count.
func (a *api) admit(r *http.Request) bool {
	if !a.allow("auth:"+a.clientIP(r), 20) {
		return false
	}
	select {
	case a.slots <- struct{}{}:
		return true
	default:
		return false
	}
}

const prefix = "$argon2id$v=19$m=32768,t=3,p=1$"

func derive(password string, salt []byte) string {
	enc := base64.RawStdEncoding
	return prefix + enc.EncodeToString(salt) + "$" + enc.EncodeToString(argon2.IDKey([]byte(password), salt, 3, 32768, 1, 32))
}
func matches(password, encoded string) bool {
	salt, _, _ := strings.Cut(strings.TrimPrefix(encoded, prefix), "$")
	decoded, err := base64.RawStdEncoding.DecodeString(salt)
	if err != nil || len(decoded) != 16 {
		decoded = make([]byte, 16)
	}
	return subtle.ConstantTimeCompare([]byte(derive(password, decoded)), []byte(encoded)) == 1
}

type pair struct {
	Access  string `json:"access"`
	Refresh string `json:"refresh"`
}

// Shared account credential policy for direct login and first-party device approval.
func accountCredentials(email, password string) (string, bool) {
	email = strings.ToLower(strings.TrimSpace(email))
	addr, err := mail.ParseAddress(email)
	return email, err == nil && addr.Address == email && len(email) <= 254 && len(password) >= 12 && len(password) <= 256
}

func (a *api) prepareAccount(ctx context.Context, email, password string, register bool) (db.PasswordRow, error) {
	if register {
		return db.PasswordRow{PasswordHash: derive(password, random(16))}, nil
	}
	u, err := db.New(a.pool).Password(ctx, email)
	if !matches(password, u.PasswordHash) || err != nil {
		return db.PasswordRow{}, denied
	}
	return u, nil
}

func validDisplayName(name string) bool {
	trimmed := strings.TrimSpace(name)
	return len(trimmed) >= 1 && len(trimmed) <= 80 && strings.IndexFunc(trimmed, unicode.IsControl) < 0
}

// Account creation/locking and mandatory Kids setup are shared by both entry
// points. Changes to registration/account policy belong here, not in a TV flow.
func ensureAccount(ctx context.Context, tx pgx.Tx, u *db.PasswordRow, email string, register bool, displayName string) error {
	if register {
		err := tx.QueryRow(ctx, "INSERT INTO accounts(email,password_hash) VALUES($1,$2) RETURNING id::text", email, u.PasswordHash).Scan(&u.ID)
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return conflict
		}
		if err != nil {
			return err
		}
	} else {
		if err := tx.QueryRow(ctx, "SELECT id::text FROM accounts WHERE id=$1 AND password_hash=$2 FOR UPDATE", u.ID, u.PasswordHash).Scan(&u.ID); err != nil {
			return denied
		}
	}
	if err := ensureKidsProfile(ctx, tx, u.ID); err != nil {
		return err
	}
	if !register {
		return nil
	}
	var profileID string
	if err := tx.QueryRow(ctx, `INSERT INTO profiles(account_id,name,avatar,max_age) VALUES($1,$2,'orbit',21) RETURNING id::text`, u.ID, strings.TrimSpace(displayName)).Scan(&profileID); err != nil {
		return err
	}
	return ensureBuiltinProviders(ctx, tx, profileID)
}

func mintAccountSession(ctx context.Context, tx pgx.Tx, account, device string, p pair) (string, error) {
	var sid string
	if err := tx.QueryRow(ctx, "INSERT INTO sessions(account_id,device,access_hash) VALUES($1,$2,$3) RETURNING id::text", account, device, hash(p.Access)).Scan(&sid); err != nil {
		return "", err
	}
	_, err := tx.Exec(ctx, "INSERT INTO refresh_tokens(digest,session_id) VALUES($1,$2)", hash(p.Refresh), sid)
	return sid, err
}

func (a *api) credentials(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct {
		Email, Password, Device, Name string
		AcceptTerms                   bool `json:"acceptTerms"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	email, valid := accountCredentials(b.Email, b.Password)
	register := r.URL.Path == "/v1/register"
	if !valid || len(b.Device) > 80 || (register && (!b.AcceptTerms || !validDisplayName(b.Name))) {
		return nil, bad
	}
	if !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	ctx := r.Context()
	u, err := a.prepareAccount(ctx, email, b.Password, register)
	if err != nil {
		return nil, err
	}
	p := pair{token(), token()}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := ensureAccount(ctx, tx, &u, email, register, b.Name); err != nil {
			return err
		}
		_, err := mintAccountSession(ctx, tx, u.ID, b.Device, p)
		return err
	})
	return p, err
}
func (a *api) refresh(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct{ Refresh string }
	if decode(r, &b) != nil || len(b.Refresh) != 43 {
		return nil, bad
	}
	ctx := r.Context()
	p := pair{token(), token()}
	replay := false
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var sid string
		err := tx.QueryRow(ctx, `SELECT s.id::text,t.used FROM sessions s JOIN refresh_tokens t ON t.session_id=s.id
WHERE t.digest=$1 AND NOT s.revoked AND s.expires_at>now() FOR UPDATE OF s,t`, hash(b.Refresh)).Scan(&sid, &replay)
		if errors.Is(err, pgx.ErrNoRows) {
			return denied
		}
		if err != nil {
			return err
		}
		if replay {
			// Commit revocation before returning the authentication error.
			_, err = tx.Exec(ctx, "UPDATE sessions SET revoked=true WHERE id=$1", sid)
			return err
		}
		if _, err = tx.Exec(ctx, "UPDATE refresh_tokens SET used=true WHERE digest=$1", hash(b.Refresh)); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "UPDATE sessions SET access_hash=$1,access_until=now()+interval '10 minutes' WHERE id=$2", hash(p.Access), sid); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "INSERT INTO refresh_tokens(digest,session_id) VALUES($1,$2)", hash(p.Refresh), sid)
		return err
	})
	if replay && err == nil {
		return nil, denied
	}
	return p, err
}
func (a *api) revoke(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("id")
	if id == "" {
		id = u.Session
	}
	tag, err := a.pool.Exec(r.Context(), "UPDATE sessions SET revoked=true WHERE account_id=$1 AND id::text=$2", u.Account, id)
	if err == nil && tag.RowsAffected() == 0 {
		return nil, missing
	}
	return nil, err
}
func (a *api) changePassword(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ Current, Password string }
	if decode(r, &b) != nil || len(b.Password) < 12 || len(b.Password) > 256 {
		return nil, bad
	}
	if !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	ctx := r.Context()
	old, err := db.New(a.pool).Password(ctx, u.Email)
	if err != nil || !matches(b.Current, old.PasswordHash) {
		return nil, denied
	}
	next := derive(b.Password, random(16))
	return nil, pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, "UPDATE accounts SET password_hash=$1 WHERE id=$2 AND password_hash=$3", next, u.Account, old.PasswordHash)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return denied
		}
		_, err = tx.Exec(ctx, "UPDATE sessions SET revoked=true WHERE account_id=$1", u.Account)
		return err
	})
}

func (a *api) deleteAccount(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ Password, Confirm string }
	if decode(r, &b) != nil || b.Confirm != "DELETE" || len(b.Password) < 12 || len(b.Password) > 256 {
		return nil, bad
	}
	if !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	ctx := r.Context()
	stored, err := db.New(a.pool).Password(ctx, u.Email)
	if err != nil || !matches(b.Password, stored.PasswordHash) {
		return nil, denied
	}
	tag, err := a.pool.Exec(ctx, "DELETE FROM accounts WHERE id=$1 AND password_hash=$2", u.Account, stored.PasswordHash)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, denied
	}
	return map[string]bool{"ok": true}, nil
}
