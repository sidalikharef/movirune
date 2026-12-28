package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type installation struct {
	Installed bool `json:"installed"`
	Enabled   bool `json:"enabled"`
}

func (a *api) tvmaze(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx, id := r.Context(), r.PathValue("profile")
	var state installation
	var input struct {
		Enabled *bool
		Query   string
	}
	if r.Method == "PUT" || r.Method == "POST" {
		if decode(r, &input) != nil {
			return nil, bad
		}
		input.Query = strings.TrimSpace(input.Query)
		if r.Method == "PUT" && (input.Enabled == nil || input.Query != "") || r.Method == "POST" && (input.Enabled != nil || input.Query == "" || len(input.Query) > 100) {
			return nil, bad
		}
	}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		if err := ensureBuiltinProviders(ctx, tx, id); err != nil {
			return err
		}
		switch r.Method {
		case "PUT":
			state = installation{true, *input.Enabled}
			if _, err := tx.Exec(ctx, "INSERT INTO discovery_addons VALUES($1,'tvmaze',$2) ON CONFLICT(profile_id,addon) DO UPDATE SET enabled=excluded.enabled", id, state.Enabled); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, "UPDATE profile_providers SET enabled=$2,removed=false,updated_at=now() WHERE profile_id=$1 AND provider='tvmaze'", id, state.Enabled)
			return err
		case "DELETE":
			if _, err := tx.Exec(ctx, "DELETE FROM discovery_addons WHERE profile_id=$1 AND addon='tvmaze'", id); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, "UPDATE profile_providers SET enabled=false,removed=true,updated_at=now() WHERE profile_id=$1 AND provider='tvmaze'", id)
			return err
		default:
			err := tx.QueryRow(ctx, "SELECT enabled FROM discovery_addons WHERE profile_id=$1 AND addon='tvmaze'", id).Scan(&state.Enabled)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil
			}
			state.Installed = err == nil
			return err
		}
	})
	if err != nil {
		return nil, err
	}
	if r.Method != "POST" {
		return state, nil
	}
	if !state.Enabled {
		return nil, failure{403, "disabled"}
	}
	if !a.allow("tvmaze", 18) {
		return nil, busy
	}
	return searchShows(ctx, input.Query)
}

// Fixed HTTPS origin. Dial only a validated IPv4 answer, never a second DNS lookup.
var special = []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "168.63.129.16/32"}

func public(ip netip.Addr) bool {
	if !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, block := range special {
		if netip.MustParsePrefix(block).Contains(ip) {
			return false
		}
	}
	return true
}

var unavailable = failure{502, "provider_unavailable"}

func dialProvider(ctx context.Context, _, addr string) (net.Conn, error) {
	if addr != "api.tvmaze.com:443" && addr != "api.themoviedb.org:443" {
		return nil, unavailable
	}
	return dialPublic(ctx, strings.TrimSuffix(addr, ":443"))
}
func dialPublic(ctx context.Context, host string) (net.Conn, error) {
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return nil, unavailable
	}
	for _, ip := range ips {
		if !public(ip) {
			return nil, unavailable
		}
	}
	return (&net.Dialer{}).DialContext(ctx, "tcp4", net.JoinHostPort(ips[0].String(), "443"))
}

var provider = &http.Client{
	Timeout:       5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport:     &http.Transport{DialContext: dialProvider, MaxConnsPerHost: 2, IdleConnTimeout: 30 * time.Second, MaxResponseHeaderBytes: 16384},
}

type show struct {
	ID        int64    `json:"id"`
	Name      string   `json:"name"`
	Language  string   `json:"language"`
	Premiered string   `json:"premiered"`
	Genres    []string `json:"genres"`
}

func searchShows(ctx context.Context, q string) ([]show, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.tvmaze.com/search/shows?q="+url.QueryEscape(q), nil)
	if err != nil {
		return nil, unavailable
	}
	req.Header.Set("User-Agent", "Movirune/0.1 (github.com/sidalikharef/movirune)")
	res, err := provider.Do(req)
	if err != nil {
		return nil, unavailable
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return nil, busy
	}
	if res.StatusCode != 200 {
		return nil, unavailable
	}
	return parseShows(res.Body)
}
func parseShows(r io.Reader) ([]show, error) {
	const limit = 256 << 10
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	var rows []struct{ Show show }
	if err != nil || len(b) > limit || json.Unmarshal(b, &rows) != nil || rows == nil || len(rows) > 20 {
		return nil, unavailable
	}
	out := []show{}
	for _, row := range rows {
		s := row.Show
		if s.ID <= 0 || s.ID > 2147483647 || strings.TrimSpace(s.Name) == "" || len(s.Name) > 256 || len(s.Language) > 64 || len(s.Premiered) > 10 || len(s.Genres) > 12 {
			return nil, unavailable
		}
		for _, g := range s.Genres {
			if len(g) > 64 {
				return nil, unavailable
			}
		}
		if s.Genres == nil {
			s.Genres = []string{}
		}
		out = append(out, s)
	}
	return out, nil
}
