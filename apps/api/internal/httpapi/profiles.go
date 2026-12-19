package httpapi

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
	"net/http"
	"regexp"
	"strings"
)

var pinPattern = regexp.MustCompile("^[0-9]{4}$")
var legacyPinPattern = regexp.MustCompile("^[0-9]{4,10}$")
var keyPattern = regexp.MustCompile("^[a-zA-Z0-9._:-]{1,128}$")

// Every read and write resolves both the authenticated account and profile.
// Serialize per-profile mutations so commit order equals revision order.
func authorize(ctx context.Context, tx pgx.Tx, u db.AuthenticateRow, id string) error {
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT pin_hash='' OR EXISTS(SELECT 1 FROM profile_access WHERE profile_id=p.id AND session_id=$3 AND expires_at>now())
FROM profiles p WHERE p.account_id=$1 AND p.id::text=$2 FOR UPDATE`, u.Account, id, u.Session).Scan(&allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		return missing
	}
	if err != nil {
		return err
	}
	if !allowed {
		return failure{403, "pin_required"}
	}
	return nil
}
func ensureKidsProfile(ctx context.Context, tx pgx.Tx, account string) error {
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO profiles(account_id,name,avatar,pin_hash,max_age,system_kind)
SELECT $1,'Kids','kids-owl','',7,'kids'
WHERE NOT EXISTS (SELECT 1 FROM profiles WHERE account_id=$1 AND system_kind='kids')
RETURNING id::text`, account).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		if err = tx.QueryRow(ctx, "SELECT id::text FROM profiles WHERE account_id=$1 AND system_kind='kids'", account).Scan(&id); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	return ensureBuiltinProviders(ctx, tx, id)
}
func (a *api) parental(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ Password string }
	if decode(r, &b) != nil || len(b.Password) < 12 || len(b.Password) > 256 {
		return nil, bad
	}
	if !a.allow("parental:"+u.Account, 8) || !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	id := r.PathValue("profile")
	var allowed bool
	if err := a.pool.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM profiles WHERE id::text=$2 AND account_id=$1 AND system_kind='kids')", u.Account, id).Scan(&allowed); err != nil {
		return nil, err
	}
	if !allowed {
		return nil, missing
	}
	stored, err := db.New(a.pool).Password(r.Context(), u.Email)
	if err != nil || !matches(b.Password, stored.PasswordHash) {
		return nil, denied
	}
	return map[string]bool{"ok": true}, nil
}
func (a *api) profile(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("profile")
	ctx := r.Context()
	var b struct {
		Name, Avatar string
		PIN          *string
		MaxAge       int
	}
	var encoded *string
	if r.Method != "DELETE" {
		if decode(r, &b) != nil || strings.TrimSpace(b.Name) == "" || len(b.Name) > 80 || !keyPattern.MatchString(b.Avatar) || b.MaxAge < 0 || b.MaxAge > 21 {
			return nil, bad
		}
		if b.PIN != nil {
			s := ""
			if *b.PIN != "" {
				if !pinPattern.MatchString(*b.PIN) {
					return nil, bad
				}
				if !a.admit(r) {
					return nil, busy
				}
				s = derive(*b.PIN, random(16))
				<-a.slots
			}
			encoded = &s
		}
	}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if id == "" {
			if err := tx.QueryRow(ctx, `INSERT INTO profiles(account_id,name,avatar,pin_hash,max_age) VALUES($1,$2,$3,coalesce($4,''),$5) RETURNING id::text`, u.Account, b.Name, b.Avatar, encoded, b.MaxAge).Scan(&id); err != nil {
				return err
			}
			return ensureBuiltinProviders(ctx, tx, id)
		}
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		if r.Method == "DELETE" {
			var kind string
			if err := tx.QueryRow(ctx, "SELECT system_kind FROM profiles WHERE id=$1 AND account_id=$2 FOR UPDATE", id, u.Account).Scan(&kind); err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return missing
				}
				return err
			}
			if kind == "kids" {
				return failure{403, "system_profile"}
			}
			_, err := tx.Exec(ctx, "DELETE FROM profiles WHERE id=$1 AND account_id=$2", id, u.Account)
			return err
		}
		var kind, currentName string
		var currentMaxAge int
		if err := tx.QueryRow(ctx, "SELECT system_kind,name,max_age FROM profiles WHERE id=$1 AND account_id=$2 FOR UPDATE", id, u.Account).Scan(&kind, &currentName, &currentMaxAge); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return missing
			}
			return err
		}
		if kind == "kids" {
			if b.Name != currentName || b.MaxAge != currentMaxAge || (b.PIN != nil && *b.PIN != "") {
				return failure{403, "system_profile"}
			}
			_, err := tx.Exec(ctx, "UPDATE profiles SET avatar=$1 WHERE id=$2 AND account_id=$3", b.Avatar, id, u.Account)
			return err
		}
		if encoded != nil {
			if _, err := tx.Exec(ctx, "DELETE FROM profile_access WHERE profile_id=$1", id); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `UPDATE profiles SET name=$1,avatar=$2,pin_hash=coalesce($3,pin_hash),max_age=$4 WHERE id=$5 AND account_id=$6`, b.Name, b.Avatar, encoded, b.MaxAge, id, u.Account)
		return err
	})
	return map[string]string{"id": id}, err
}
func (a *api) unlock(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ PIN string }
	if decode(r, &b) != nil || !legacyPinPattern.MatchString(b.PIN) {
		return nil, bad
	}
	id := r.PathValue("profile")
	if !a.allow("pin:"+u.Account, 6) || !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	ctx := r.Context()
	return nil, pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var encoded string
		err := tx.QueryRow(ctx, "SELECT pin_hash FROM profiles WHERE id::text=$1 AND account_id=$2 FOR UPDATE", id, u.Account).Scan(&encoded)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if !matches(b.PIN, encoded) {
			return denied
		}
		_, err = tx.Exec(ctx, `INSERT INTO profile_access(account_id,profile_id,session_id) VALUES($1,$2,$3) ON CONFLICT(session_id,profile_id) DO UPDATE SET expires_at=excluded.expires_at`, u.Account, id, u.Session)
		return err
	})
}
