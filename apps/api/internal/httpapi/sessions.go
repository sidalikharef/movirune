package httpapi

import (
	"net/http"
	"strings"
	"unicode"

	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func validDeviceName(name string) bool {
	trimmed := strings.TrimSpace(name)
	return len(trimmed) >= 1 && len(trimmed) <= 80 && strings.IndexFunc(trimmed, unicode.IsControl) < 0
}

func (a *api) renameSession(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ Device string }
	if decode(r, &b) != nil || !validDeviceName(b.Device) {
		return nil, bad
	}
	id := r.PathValue("id")
	name := strings.TrimSpace(b.Device)
	tag, err := a.pool.Exec(r.Context(), `UPDATE sessions SET device=$3 WHERE account_id=$1 AND id::text=$2 AND NOT revoked`, u.Account, id, name)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, missing
	}
	return map[string]any{"ok": true, "device": name}, nil
}
