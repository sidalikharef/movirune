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

type catalogExtra struct {
	Name       string   `json:"name"`
	IsRequired bool     `json:"isRequired,omitempty"`
	Options    []string `json:"options,omitempty"`
}
type declaration struct {
	ID    string         `json:"id"`
	Type  string         `json:"type"`
	Name  string         `json:"name"`
	Extra []catalogExtra `json:"extra,omitempty"`
}
type resourceSpec struct {
	Name       string   `json:"name"`
	Types      []string `json:"types,omitempty"`
	IDPrefixes []string `json:"idPrefixes,omitempty"`
}
type configField struct {
	Key         string   `json:"key"`
	Label       string   `json:"label"`
	Type        string   `json:"type"`
	Description string   `json:"description,omitempty"`
	Required    bool     `json:"required,omitempty"`
	Secret      bool     `json:"secret,omitempty"`
	Options     []string `json:"options,omitempty"`
}
type manifest struct {
	ID                   string         `json:"id"`
	Name                 string         `json:"name"`
	Description          string         `json:"description"`
	Version              string         `json:"version"`
	ManifestVersion      int            `json:"manifestVersion"`
	Author               string         `json:"author,omitempty"`
	Homepage             string         `json:"homepage,omitempty"`
	Logo                 string         `json:"logo,omitempty"`
	Background           string         `json:"background,omitempty"`
	Types                []string       `json:"types"`
	Resources            []string       `json:"resources"`
	UnsupportedResources []string       `json:"unsupportedResources,omitempty"`
	ResourceSpecs        []resourceSpec `json:"resourceSpecs,omitempty"`
	IDPrefixes           []string       `json:"idPrefixes,omitempty"`
	Catalogs             []declaration  `json:"catalogs"`
	AddonCatalogs        []declaration  `json:"addonCatalogs,omitempty"`
	Permissions          []string       `json:"permissions,omitempty"`
	Platforms            []string       `json:"platforms,omitempty"`
	ConfigSchema         []configField  `json:"configSchema,omitempty"`
	NeedsConfig          bool           `json:"needsConfig"`
}
type installed struct {
	Manifest manifest  `json:"manifest"`
	Enabled  bool      `json:"enabled"`
	Checked  time.Time `json:"checked"`
	Origin   string    `json:"origin"`
}

var semver = regexp.MustCompile(`^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(-[a-zA-Z0-9.-]{1,32})?$`)
var publicHost = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,24}$`)
var manifestPermissions = map[string]bool{
	"metadata.read":  true,
	"catalog.read":   true,
	"stream.read":    true,
	"subtitles.read": true,
}
var manifestPlatforms = map[string]bool{
	"linux": true, "windows": true, "macos": true, "android": true, "ios": true,
	"androidtv": true, "googletv": true, "vidaa": true, "webos": true, "web": true, "tvos": true,
}
var configTypes = map[string]bool{
	"text": true, "url": true, "number": true, "boolean": true,
	"select": true, "multiselect": true, "secret": true,
}

func approvedHomepage(raw string) bool {
	if raw == "" {
		return true
	}
	if len(raw) > 300 || strings.IndexFunc(raw, func(r rune) bool { return r < 0x20 || r == 0x7f }) >= 0 || strings.ContainsAny(raw, "?#\\") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.Port() != "" || !publicHost.MatchString(u.Host) || !strings.HasPrefix(raw, "https://"+u.Host) {
		return false
	}
	return true
}

var manifestSegment = regexp.MustCompile(`^[A-Za-z0-9._~-]{1,80}$`)
var resourceNamePattern = regexp.MustCompile(`^[a-z0-9._-]{1,32}$`)
var idPrefixPattern = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,32}$`)
var extraNamePattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,48}$`)

func approved(raw string, _ []string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 600 || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Port() != "" || u.Scheme != "https" || !publicHost.MatchString(u.Host) || !strings.HasPrefix(raw, "https://"+u.Host+"/") || !strings.HasSuffix(u.Path, "/manifest.json") {
		return false
	}
	segments := strings.Split(strings.TrimPrefix(u.Path, "/"), "/")
	if len(segments) == 0 || len(segments) > 12 {
		return false
	}
	for _, segment := range segments {
		if segment != "manifest.json" && !manifestSegment.MatchString(segment) {
			return false
		}
	}
	return segments[len(segments)-1] == "manifest.json"
}

func approvedAsset(raw string) bool {
	if raw == "" {
		return true
	}
	if len(raw) > 500 || strings.IndexFunc(raw, func(r rune) bool { return r < 0x20 || r == 0x7f || r == ' ' }) >= 0 {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.User == nil && u.Fragment == "" && u.Port() == "" && publicHost.MatchString(u.Host)
}
func newCommunity(allowed []string) *community {
	transport := provider.Transport.(*http.Transport).Clone()
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil || port != "443" || host == "" || host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
			return nil, unavailable
		}
		if _, err := netip.ParseAddr(host); err == nil && !public(netip.MustParseAddr(host)) {
			return nil, unavailable
		}
		if ip, err := netip.ParseAddr(host); err == nil {
			if !public(ip) {
				return nil, unavailable
			}
			return (&net.Dialer{}).DialContext(ctx, "tcp4", net.JoinHostPort(ip.String(), "443"))
		}
		if !publicHost.MatchString(host) {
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
		ID, Name, Description, Version, Author, Homepage, Logo, Background string
		ManifestVersion                                                    int `json:"manifestVersion"`
		Types                                                              []string
		Resources                                                          []json.RawMessage
		Catalogs                                                           []declaration
		AddonCatalogs                                                      []declaration  `json:"addonCatalogs"`
		IDPrefixes                                                         []string       `json:"idPrefixes"`
		ResourceSpecs                                                      []resourceSpec `json:"resourceSpecs"`
		Permissions                                                        []string
		Platforms                                                          []string
		ConfigSchema                                                       []configField `json:"configSchema"`
		NeedsConfig                                                        bool          `json:"needsConfig"`
		Config                                                             []struct {
			Key      string            `json:"key"`
			Title    string            `json:"title"`
			Type     string            `json:"type"`
			Default  string            `json:"default"`
			Required bool              `json:"required"`
			Secret   bool              `json:"secret"`
			Options  []json.RawMessage `json:"options"`
		} `json:"config"`
		BehaviorHints struct {
			ConfigurationRequired bool
		}
	}
	var zero manifest
	invalidManifest := failure{422, "invalid_manifest"}
	if len(b) > 256<<10 || json.Unmarshal(b, &raw) != nil || !keyPattern.MatchString(raw.ID) || !semver.MatchString(raw.Version) || (raw.ManifestVersion != 0 && (raw.ManifestVersion < 1 || raw.ManifestVersion > 2)) || strings.TrimSpace(raw.Name) == "" || len(raw.Name) > 120 || len(raw.Description) > 1500 || len(strings.TrimSpace(raw.Author)) > 120 || !approvedHomepage(raw.Homepage) || !approvedAsset(raw.Logo) || !approvedAsset(raw.Background) || len(raw.Types) == 0 || len(raw.Types) > 16 || len(raw.Resources) == 0 || len(raw.Resources) > 32 || len(raw.Catalogs) > 32 || len(raw.AddonCatalogs) > 32 || len(raw.IDPrefixes) > 16 || len(raw.Permissions) > 16 || len(raw.Platforms) > 12 || len(raw.ConfigSchema) > 24 || len(raw.Config) > 24 {
		return zero, invalidManifest
	}
	manifestVersion := raw.ManifestVersion
	if manifestVersion == 0 {
		manifestVersion = 1
	}
	if len(raw.ConfigSchema) == 0 && len(raw.Config) > 0 {
		for _, field := range raw.Config {
			kind := strings.ToLower(strings.TrimSpace(field.Type))
			switch kind {
			case "string", "text", "":
				kind = "text"
			case "password", "secret":
				kind = "secret"
			case "bool", "boolean":
				kind = "boolean"
			case "number":
				kind = "number"
			case "url":
				kind = "url"
			case "enum", "select":
				kind = "select"
			case "multiselect":
				kind = "multiselect"
			default:
				kind = ""
			}
			label := strings.TrimSpace(field.Title)
			if label == "" {
				label = strings.TrimSpace(field.Key)
			}
			options := []string{}
			for _, rawOption := range field.Options {
				var text string
				if json.Unmarshal(rawOption, &text) == nil {
					options = append(options, text)
					continue
				}
				var object struct {
					Value string `json:"value"`
				}
				if json.Unmarshal(rawOption, &object) == nil && object.Value != "" {
					options = append(options, object.Value)
				}
			}
			raw.ConfigSchema = append(raw.ConfigSchema, configField{Key: field.Key, Label: label, Type: kind, Required: field.Required, Secret: field.Secret || kind == "secret", Options: options})
		}
	}
	m := manifest{ID: raw.ID, Name: raw.Name, Description: raw.Description, Version: raw.Version, ManifestVersion: manifestVersion, Author: strings.TrimSpace(raw.Author), Homepage: raw.Homepage, Logo: raw.Logo, Background: raw.Background, Types: raw.Types, Catalogs: raw.Catalogs, AddonCatalogs: raw.AddonCatalogs, IDPrefixes: raw.IDPrefixes, Permissions: raw.Permissions, Platforms: raw.Platforms, ConfigSchema: raw.ConfigSchema, NeedsConfig: raw.BehaviorHints.ConfigurationRequired || raw.NeedsConfig}
	for _, permission := range m.Permissions {
		if !manifestPermissions[permission] {
			return zero, invalidManifest
		}
	}
	for _, platform := range m.Platforms {
		if !manifestPlatforms[platform] {
			return zero, invalidManifest
		}
	}
	configKeys := map[string]bool{}
	for _, field := range m.ConfigSchema {
		if !keyPattern.MatchString(field.Key) || configKeys[field.Key] || strings.TrimSpace(field.Label) == "" || len(field.Label) > 120 || len(field.Description) > 300 || !configTypes[field.Type] {
			return zero, invalidManifest
		}
		configKeys[field.Key] = true
		if (field.Type == "select" || field.Type == "multiselect") && (len(field.Options) == 0 || len(field.Options) > 32) {
			return zero, invalidManifest
		}
		if field.Type != "select" && field.Type != "multiselect" && len(field.Options) > 0 {
			return zero, invalidManifest
		}
		for _, option := range field.Options {
			if strings.TrimSpace(option) == "" || len(option) > 120 {
				return zero, invalidManifest
			}
		}
		if field.Required {
			m.NeedsConfig = true
		}
	}
	hasMoviruneType := false
	for _, kind := range m.Types {
		if !resourceNamePattern.MatchString(kind) {
			return zero, invalidManifest
		}
		if kind == "movie" || kind == "series" {
			hasMoviruneType = true
		}
	}
	if !hasMoviruneType {
		return zero, invalidManifest
	}
	for _, prefix := range m.IDPrefixes {
		if !idPrefixPattern.MatchString(prefix) {
			return zero, invalidManifest
		}
	}
	supported := map[string]bool{"catalog": true, "meta": true, "stream": true, "subtitles": true, "addon_catalog": true}
	for _, resource := range raw.Resources {
		var name string
		var spec resourceSpec
		if json.Unmarshal(resource, &name) == nil {
			spec.Name = name
		} else {
			var item struct {
				Name       string   `json:"name"`
				Types      []string `json:"types"`
				IDPrefixes []string `json:"idPrefixes"`
			}
			if json.Unmarshal(resource, &item) != nil || item.Name == "" {
				return zero, invalidManifest
			}
			spec = resourceSpec{Name: item.Name, Types: item.Types, IDPrefixes: item.IDPrefixes}
			if len(spec.Types) > 8 || len(spec.IDPrefixes) > 16 {
				return zero, invalidManifest
			}
			for _, kind := range spec.Types {
				if !resourceNamePattern.MatchString(kind) {
					return zero, invalidManifest
				}
			}
			for _, prefix := range spec.IDPrefixes {
				if !idPrefixPattern.MatchString(prefix) {
					return zero, invalidManifest
				}
			}
		}
		if !resourceNamePattern.MatchString(spec.Name) {
			return zero, invalidManifest
		}
		if !slices.Contains(m.Resources, spec.Name) {
			m.Resources = append(m.Resources, spec.Name)
		}
		if !supported[spec.Name] && !slices.Contains(m.UnsupportedResources, spec.Name) {
			m.UnsupportedResources = append(m.UnsupportedResources, spec.Name)
		}
		m.ResourceSpecs = append(m.ResourceSpecs, spec)
	}
	if len(raw.ResourceSpecs) > 0 {
		specs := make([]resourceSpec, 0, len(raw.ResourceSpecs))
		for _, spec := range raw.ResourceSpecs {
			if !resourceNamePattern.MatchString(spec.Name) || !slices.Contains(m.Resources, spec.Name) || len(spec.Types) > 8 || len(spec.IDPrefixes) > 16 {
				return zero, invalidManifest
			}
			for _, kind := range spec.Types {
				if !resourceNamePattern.MatchString(kind) {
					return zero, invalidManifest
				}
			}
			for _, prefix := range spec.IDPrefixes {
				if !idPrefixPattern.MatchString(prefix) {
					return zero, invalidManifest
				}
			}
			specs = append(specs, spec)
		}
		m.ResourceSpecs = specs
	}
	if slices.Contains(m.Resources, "catalog") != (len(m.Catalogs) > 0) {
		return zero, invalidManifest
	}
	for _, d := range m.Catalogs {
		if !keyPattern.MatchString(d.ID) || !slices.Contains(m.Types, d.Type) || len(d.Name) > 120 {
			return zero, invalidManifest
		}
		if len(d.Extra) > 16 {
			return zero, invalidManifest
		}
		for _, extra := range d.Extra {
			if !extraNamePattern.MatchString(extra.Name) || len(extra.Options) > 256 {
				return zero, invalidManifest
			}
			for _, option := range extra.Options {
				if strings.TrimSpace(option) == "" || len(option) > 120 {
					return zero, invalidManifest
				}
			}
		}
	}
	for _, d := range m.AddonCatalogs {
		if !keyPattern.MatchString(d.ID) || !regexp.MustCompile(`^[A-Za-z0-9._-]{1,32}$`).MatchString(d.Type) || len(d.Name) > 120 {
			return zero, invalidManifest
		}
	}
	_ = raw.Resources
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
		return empty, failure{422, "invalid_manifest_url"}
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
		return empty, failure{502, "manifest_unreachable"}
	}
	defer res.Body.Close()
	typ, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || typ != "application/json" || res.StatusCode != 200 {
		return empty, failure{502, "manifest_unreachable"}
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, (256<<10)+1))
	if err != nil {
		return empty, unavailable
	}
	if len(b) > 256<<10 {
		return nil, failure{422, "manifest_too_large"}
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
	var input struct {
		Action, URL, ID, Type, Catalog string
		Manifest                       json.RawMessage `json:"manifest"`
	}
	if decode(r, &input) != nil {
		return nil, bad
	}
	var row installed
	var list = []installed{}
	kids := false
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		kind, err := profileSystemKind(ctx, tx, u.Account, id)
		if err != nil {
			return err
		}
		if kind == "kids" {
			kids = true
			return nil
		}
		switch input.Action {
		case "preview", "install":
			row.Origin = input.URL
			return nil
		case "list":
			rows, err := tx.Query(ctx, `SELECT a.manifest,coalesce(pref.enabled,false),a.checked_at,a.origin
FROM account_addons a
JOIN profiles p ON p.id=$2 AND p.account_id=$1
LEFT JOIN profile_addon_preferences pref ON pref.profile_id=p.id AND pref.addon=a.addon
WHERE a.account_id=$1 ORDER BY a.addon`, u.Account, id)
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
			if _, err := tx.Exec(ctx, `DELETE FROM profile_addon_preferences WHERE addon=$2 AND profile_id IN (SELECT id FROM profiles WHERE account_id=$1)`, u.Account, input.ID); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, "DELETE FROM account_addons WHERE account_id=$1 AND addon=$2", u.Account, input.ID)
			return err
		case "streams":
			return nil
		case "refresh", "enable", "disable", "catalog":
			err := tx.QueryRow(ctx, `SELECT a.manifest,coalesce(pref.enabled,false),a.checked_at,a.origin
FROM account_addons a
JOIN profiles p ON p.id=$2 AND p.account_id=$1
LEFT JOIN profile_addon_preferences pref ON pref.profile_id=p.id AND pref.addon=a.addon
WHERE a.account_id=$1 AND a.addon=$3`, u.Account, id, input.ID).Scan(&row.Manifest, &row.Enabled, &row.Checked, &row.Origin)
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
			if enable && !approved(row.Origin, a.community.allowed) {
				return bad
			}
			_, err = tx.Exec(ctx, `INSERT INTO profile_addon_preferences(profile_id,addon,enabled,updated_at) VALUES($1,$2,$3,now())
ON CONFLICT(profile_id,addon) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=now()`, id, input.ID, enable)
			return err
		default:
			return bad
		}
	})
	if err != nil {
		return nil, err
	}
	if kids {
		return nil, failure{403, "kids_content_blocked"}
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
				rs, err := tx.Query(ctx, `SELECT a.manifest,true,a.checked_at,a.origin
FROM account_addons a
JOIN profiles p ON p.id=$2 AND p.account_id=$1
JOIN profile_addon_preferences pref ON pref.profile_id=p.id AND pref.addon=a.addon
WHERE a.account_id=$1 AND pref.enabled=true ORDER BY a.addon`, u.Account, id)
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
	var m manifest
	if input.Action == "install" && len(input.Manifest) > 0 {
		if len(input.Manifest) > 256<<10 {
			return nil, failure{422, "manifest_too_large"}
		}
		if !approved(row.Origin, a.community.allowed) {
			return nil, failure{422, "invalid_manifest_url"}
		}
		m, err = parseManifest(input.Manifest)
	} else {
		m, err = a.community.fetch(ctx, row.Origin)
	}
	if err != nil {
		return nil, err
	}
	if input.Action == "preview" {
		return m, nil
	}
	if m.ID != input.ID {
		return nil, conflict
	}
	// Never hold a database connection across network I/O. Refresh resets consent for all profiles.
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		if input.Action == "refresh" {
			tag, err := tx.Exec(ctx, `UPDATE account_addons SET manifest=$1,checked_at=now() WHERE account_id=$2 AND addon=$3 AND origin=$4`, m, u.Account, m.ID, row.Origin)
			if err == nil && tag.RowsAffected() == 0 {
				return missing
			}
			if err != nil {
				return err
			}
			_, err = tx.Exec(ctx, `UPDATE profile_addon_preferences SET enabled=false,updated_at=now() WHERE addon=$2 AND profile_id IN (SELECT id FROM profiles WHERE account_id=$1)`, u.Account, m.ID)
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO account_addons(account_id,addon,origin,manifest)
SELECT $1::uuid,$2,$3,$4 WHERE (SELECT count(*) FROM account_addons WHERE account_id=$1::uuid)<16
ON CONFLICT DO NOTHING`, u.Account, m.ID, row.Origin, m)
		if err == nil && tag.RowsAffected() == 0 {
			return conflict
		}
		return err
	})
	return m, err
}
