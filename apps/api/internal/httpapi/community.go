package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type community struct {
	allowed []string
	client  *http.Client
	slots   chan struct{}
}

type declaration struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Name string `json:"name"`
}
type manifest struct {
	ID          string        `json:"id"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	Version     string        `json:"version"`
	Types       []string      `json:"types"`
	Resources   []string      `json:"resources"`
	Catalogs    []declaration `json:"catalogs"`
	NeedsConfig bool          `json:"needsConfig"`
}
type installed struct {
	Manifest manifest  `json:"manifest"`
	Enabled  bool      `json:"enabled"`
	Checked  time.Time `json:"checked"`
	Origin   string    `json:"origin"`
}

var semver = regexp.MustCompile(`^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(-[a-zA-Z0-9.-]{1,32})?$`)
var publicHost = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,24}$`)

func approved(raw string, allowed []string) bool {
	u, err := url.Parse(raw)
	return err == nil && len(raw) <= 300 && u.User == nil && publicHost.MatchString(u.Host) && raw == "https://"+u.Host+"/manifest.json" && slices.Contains(allowed, raw)
}
func newCommunity(allowed []string) *community {
	transport := provider.Transport.(*http.Transport).Clone()
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil || port != "443" || !approved("https://"+host+"/manifest.json", allowed) {
			return nil, unavailable
		}
		return dialPublic(ctx, host)
	}
	client := *provider
	client.Transport = transport
	return &community{allowed, &client, make(chan struct{}, 3)}
}
func parseManifest(b []byte) (manifest, error) {
	var raw struct {
		ID, Name, Description, Version string
		Types                          []string
		Resources                      []json.RawMessage
		Catalogs                       []declaration
		BehaviorHints                  struct{ ConfigurationRequired bool }
	}
	var zero manifest
	if len(b) > 256<<10 || json.Unmarshal(b, &raw) != nil || !keyPattern.MatchString(raw.ID) || !semver.MatchString(raw.Version) || strings.TrimSpace(raw.Name) == "" || len(raw.Name) > 120 || len(raw.Description) > 1500 || len(raw.Types) == 0 || len(raw.Types) > 8 || len(raw.Resources) == 0 || len(raw.Resources) > 16 || len(raw.Catalogs) > 32 {
		return zero, unavailable
	}
	m := manifest{ID: raw.ID, Name: raw.Name, Description: raw.Description, Version: raw.Version, Types: raw.Types, Catalogs: raw.Catalogs, NeedsConfig: raw.BehaviorHints.ConfigurationRequired}
	for _, kind := range m.Types {
		if kind != "movie" && kind != "series" {
			return zero, unavailable
		}
	}
	for _, resource := range raw.Resources {
		var name string
		if json.Unmarshal(resource, &name) != nil {
			var item struct{ Name string }
			if json.Unmarshal(resource, &item) != nil {
				return zero, unavailable
			}
			name = item.Name
		}
		switch name {
		case "catalog", "meta", "stream", "subtitles":
		default:
			return zero, unavailable
		}
		if !slices.Contains(m.Resources, name) {
			m.Resources = append(m.Resources, name)
		}
	}
	if slices.Contains(m.Resources, "catalog") != (len(m.Catalogs) > 0) {
		return zero, unavailable
	}
	for _, d := range m.Catalogs {
		if !keyPattern.MatchString(d.ID) || !slices.Contains(m.Types, d.Type) || len(d.Name) > 120 {
			return zero, unavailable
		}
	}
	return m, nil
}
func (c *community) fetch(ctx context.Context, raw string) (manifest, error) {
	b, err := c.read(ctx, raw, "/manifest.json")
	if err != nil {
		return manifest{}, err
	}
	return parseManifest(b)
}
func (c *community) read(ctx context.Context, raw, path string) ([]byte, error) {
	var empty []byte
	if !approved(raw, c.allowed) {
		return empty, failure{422, "origin_not_approved"}
	}
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	default:
		return empty, busy
	}
	req, err := http.NewRequestWithContext(ctx, "GET", strings.TrimSuffix(raw, "/manifest.json")+path, nil)
	if err != nil {
		return empty, bad
	}
	req.Header.Set("Accept", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return empty, unavailable
	}
	defer res.Body.Close()
	typ, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || typ != "application/json" || res.StatusCode != 200 {
		return empty, unavailable
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, (256<<10)+1))
	if err != nil {
		return empty, unavailable
	}
	if len(b) > 256<<10 {
		return nil, unavailable
	}
	return b, nil
}

type communityTitle struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

func (c *community) browse(ctx context.Context, row installed, kind, id string) ([]communityTitle, error) {
	if !row.Enabled || row.Manifest.NeedsConfig || !slices.ContainsFunc(row.Manifest.Catalogs, func(d declaration) bool { return d.Type == kind && d.ID == id }) {
		return nil, bad
	}
	data, err := c.read(ctx, row.Origin, "/catalog/"+kind+"/"+url.PathEscape(id)+".json")
	if err != nil {
		return nil, err
	}
	var reply struct{ Metas []communityTitle }
	if json.Unmarshal(data, &reply) != nil || reply.Metas == nil || len(reply.Metas) > 100 {
		return nil, unavailable
	}
	for _, m := range reply.Metas {
		if m.Type != kind || !keyPattern.MatchString(m.ID) || strings.TrimSpace(m.Name) == "" || len(m.Name) > 180 {
			return nil, unavailable
		}
	}
	return reply.Metas, nil
}

type streamSource struct {
	Name          string `json:"name,omitempty"`
	Title         string `json:"title,omitempty"`
	URL           string `json:"url,omitempty"`
	Description   string `json:"description,omitempty"`
	BehaviorHints struct {
		Filename   string `json:"filename,omitempty"`
		BingeGroup string `json:"bingeGroup,omitempty"`
	} `json:"behaviorHints,omitempty"`
}
type resolvedSource struct {
	Provider string `json:"provider"`
	Name     string `json:"name"`
	URL      string `json:"url,omitempty"`
	Kind     string `json:"kind"`
	Detail   string `json:"detail,omitempty"`
}

func safeMediaURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Fragment != "" || u.Scheme != "https" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return false
	}
	if !(u.Port() == "" || u.Port() == "443") {
		return false
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		return public(ip)
	}
	if !publicHost.MatchString(host) {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return false
	}
	for _, ip := range ips {
		if !public(ip) {
			return false
		}
	}
	return true
}
func (c *community) streams(ctx context.Context, row installed, kind, id string) ([]resolvedSource, error) {
	if !row.Enabled || row.Manifest.NeedsConfig || !slices.Contains(row.Manifest.Resources, "stream") || (kind != "movie" && kind != "series") || !keyPattern.MatchString(id) {
		return nil, bad
	}
	data, err := c.read(ctx, row.Origin, "/stream/"+kind+"/"+url.PathEscape(id)+".json")
	if err != nil {
		return nil, err
	}
	var reply struct{ Streams []streamSource }
	if json.Unmarshal(data, &reply) != nil || reply.Streams == nil || len(reply.Streams) > 50 {
		return nil, unavailable
	}
	out := []resolvedSource{}
	for _, s := range reply.Streams {
		name := strings.TrimSpace(s.Name)
		if name == "" {
			name = row.Manifest.Name
		}
		detail := strings.TrimSpace(strings.ReplaceAll(s.Title, "\n", " · "))
		if len(detail) > 200 {
			detail = detail[:200]
		}
		if len(name) > 120 {
			name = name[:120]
		}
		if s.URL != "" {
			if !safeMediaURL(s.URL) {
				continue
			}
			out = append(out, resolvedSource{Provider: row.Manifest.Name, Name: name, URL: s.URL, Kind: "https", Detail: detail})
		} else if detail != "" || strings.TrimSpace(s.Description) != "" {
			msg := detail
			if msg == "" {
				msg = strings.TrimSpace(s.Description)
			}
			if len(msg) > 200 {
				msg = msg[:200]
			}
			out = append(out, resolvedSource{Provider: row.Manifest.Name, Name: name, Kind: "info", Detail: msg})
		}
		if len(out) >= 20 {
			break
		}
	}
	return out, nil
}
func (a *api) communityAction(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx, id := r.Context(), r.PathValue("profile")
	var input struct{ Action, URL, ID, Type, Catalog string }
	if decode(r, &input) != nil {
		return nil, bad
	}
	var row installed
	var list = []installed{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		switch input.Action {
		case "preview", "install":
			row.Origin = input.URL
			return nil
		case "list":
			rows, err := tx.Query(ctx, "SELECT manifest,enabled,checked_at,origin FROM community_addons WHERE profile_id=$1 ORDER BY addon", id)
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var v installed
				if err := rows.Scan(&v.Manifest, &v.Enabled, &v.Checked, &v.Origin); err != nil {
					return err
				}
				list = append(list, v)
			}
			return rows.Err()
		case "remove":
			_, err := tx.Exec(ctx, "DELETE FROM community_addons WHERE profile_id=$1 AND addon=$2", id, input.ID)
			return err
		case "streams":
			return nil
		case "refresh", "enable", "disable", "catalog":
			err := tx.QueryRow(ctx, "SELECT manifest,enabled,checked_at,origin FROM community_addons WHERE profile_id=$1 AND addon=$2", id, input.ID).Scan(&row.Manifest, &row.Enabled, &row.Checked, &row.Origin)
			if errors.Is(err, pgx.ErrNoRows) {
				return missing
			}
			if err != nil {
				return err
			}
			if input.Action == "refresh" || input.Action == "catalog" {
				return nil
			}
			enable := input.Action == "enable"
			if enable && (row.Manifest.NeedsConfig || !approved(row.Origin, a.community.allowed)) {
				return bad
			}
			_, err = tx.Exec(ctx, "UPDATE community_addons SET enabled=$1 WHERE profile_id=$2 AND addon=$3", enable, id, input.ID)
			return err
		default:
			return bad
		}
	})
	if err != nil {
		return nil, err
	}
	if input.Action == "list" {
		return list, nil
	}
	if input.Action == "streams" {
		if !a.allow("community:"+u.Account, 20) {
			return nil, busy
		}
		rows, err := func() ([]installed, error) {
			var out []installed
			err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
				if err := authorize(ctx, tx, u, id); err != nil {
					return err
				}
				rs, err := tx.Query(ctx, "SELECT manifest,enabled,checked_at,origin FROM community_addons WHERE profile_id=$1 AND enabled=true ORDER BY addon", id)
				if err != nil {
					return err
				}
				defer rs.Close()
				for rs.Next() {
					var v installed
					if err := rs.Scan(&v.Manifest, &v.Enabled, &v.Checked, &v.Origin); err != nil {
						return err
					}
					out = append(out, v)
				}
				return rs.Err()
			})
			return out, err
		}()
		if err != nil {
			return nil, err
		}
		all := []resolvedSource{}
		for _, r := range rows {
			items, err := a.community.streams(ctx, r, input.Type, input.ID)
			if err != nil {
				continue
			}
			all = append(all, items...)
			if len(all) >= 20 {
				all = all[:20]
				break
			}
		}
		return all, nil
	}
	if input.Action != "catalog" && input.Action != "install" && input.Action != "preview" && input.Action != "refresh" {
		return nil, nil
	}
	if !a.allow("community:"+u.Account, 20) {
		return nil, busy
	}
	if input.Action == "catalog" {
		return a.community.browse(ctx, row, input.Type, input.Catalog)
	}
	m, err := a.community.fetch(ctx, row.Origin)
	if err != nil {
		return nil, err
	}
	if input.Action == "preview" {
		return m, nil
	}
	if m.ID != input.ID {
		return nil, conflict
	}
	// Never hold a database connection across network I/O. Refresh resets consent.
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		if input.Action == "refresh" {
			tag, err := tx.Exec(ctx, "UPDATE community_addons SET manifest=$1,enabled=false,checked_at=now() WHERE profile_id=$2 AND addon=$3 AND origin=$4", m, id, m.ID, row.Origin)
			if err == nil && tag.RowsAffected() == 0 {
				return missing
			}
			return err
		}
		tag, err := tx.Exec(ctx, "INSERT INTO community_addons(profile_id,addon,origin,manifest) SELECT $1::uuid,$2,$3,$4 WHERE (SELECT count(*) FROM community_addons WHERE profile_id=$1)<16 ON CONFLICT DO NOTHING", id, m.ID, row.Origin, m)
		if err == nil && tag.RowsAffected() == 0 {
			return conflict
		}
		return err
	})
	return m, err
}
