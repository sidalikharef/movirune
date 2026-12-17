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

var pinPattern = regexp.MustCompile("^[0-9]{4,10}$")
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
			_, err := tx.Exec(ctx, "DELETE FROM profiles WHERE id=$1 AND account_id=$2", id, u.Account)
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
	if decode(r, &b) != nil || !pinPattern.MatchString(b.PIN) {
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
