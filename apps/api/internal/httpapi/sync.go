package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type mutation struct {
	Key         string             `json:"key"`
	Kind        string             `json:"kind"`
	Item        string             `json:"item"`
	Base        int64              `json:"base"`
	Delete      bool               `json:"delete"`
	Position    int64              `json:"position,omitempty"`
	Duration    int64              `json:"duration,omitempty"`
	Completed   bool               `json:"completed,omitempty"`
	Series      string             `json:"series,omitempty"`
	Preferences *preferences       `json:"preferences,omitempty"`
	Collection  *collectionPayload `json:"collection,omitempty"`
}
type collectionPayload struct {
	Name  string   `json:"name"`
	Items []string `json:"items"`
}
type preferences struct {
	Language           string   `json:"language"`
	Audio              string   `json:"audio"`
	Subtitles          string   `json:"subtitles"`
	Autoplay           bool     `json:"autoplay"`
	Hidden             []string `json:"hidden"`
	SourceSort         string   `json:"sourceSort,omitempty"`
	InterfaceLanguage  string   `json:"interfaceLanguage,omitempty"`
	PreferredGenres    []string `json:"preferredGenres,omitempty"`
	PreferredLanguages []string `json:"preferredLanguages,omitempty"`
	Region             string   `json:"region,omitempty"`
	Rewatch            bool     `json:"rewatch,omitempty"`
}
type progress struct {
	Position  int64  `json:"position"`
	Duration  int64  `json:"duration"`
	Completed bool   `json:"completed"`
	Series    string `json:"series,omitempty"`
}

func (m mutation) value() (any, error) {
	if !keyPattern.MatchString(m.Key) || !keyPattern.MatchString(m.Item) || m.Base < 0 {
		return nil, bad
	}
	switch m.Kind {
	case "watchlist", "favorite":
		if !m.Delete {
			return true, nil
		}
	case "collection":
		if m.Delete {
			return nil, nil
		}
		c := m.Collection
		if c == nil || strings.TrimSpace(c.Name) == "" || len(strings.TrimSpace(c.Name)) > 80 || len(c.Items) > 200 {
			return nil, bad
		}
		items := make([]string, 0, len(c.Items))
		seen := map[string]bool{}
		for _, item := range c.Items {
			if len(item) == 0 || len(item) > 90 || !collectionItem.MatchString(item) || seen[item] {
				return nil, bad
			}
			seen[item] = true
			items = append(items, item)
		}
		return collectionPayload{Name: strings.TrimSpace(c.Name), Items: items}, nil
	case "preferences":
		if m.Item != "home" {
			return nil, bad
		}
		if !m.Delete {
			p := m.Preferences
			if p == nil || !keyPattern.MatchString(p.Language) || !keyPattern.MatchString(p.Audio) || !keyPattern.MatchString(p.Subtitles) || len(p.Hidden) > 32 || p.SourceSort != "" && p.SourceSort != "best" && p.SourceSort != "name" && p.SourceSort != "provider" || p.InterfaceLanguage != "" && !lang.MatchString(p.InterfaceLanguage) || p.Region != "" && !countryPattern.MatchString(p.Region) || len(p.PreferredGenres) > 16 || len(p.PreferredLanguages) > 8 {
				return nil, bad
			}
			for _, row := range p.Hidden {
				if len(row) > 80 {
					return nil, bad
				}
			}
			for _, genre := range p.PreferredGenres {
				if len(genre) == 0 || len(genre) > 40 || !regexp.MustCompile(`^[A-Za-z0-9 &-]+$`).MatchString(genre) {
					return nil, bad
				}
			}
			for _, language := range p.PreferredLanguages {
				if !lang.MatchString(language) {
					return nil, bad
				}
			}
			if p.PreferredGenres == nil {
				p.PreferredGenres = []string{}
			}
			if p.PreferredLanguages == nil {
				p.PreferredLanguages = []string{}
			}
			return p, nil
		}
	case "progress":
		if !m.Delete {
			if m.Position < 0 || m.Position > m.Duration || m.Duration <= 0 || m.Duration > 31536000 || m.Series != "" && !keyPattern.MatchString(m.Series) {
				return nil, bad
			}
			return progress{m.Position, m.Duration, m.Completed || m.Position == m.Duration, m.Series}, nil
		}
	default:
		return nil, bad
	}
	return nil, nil
}

func apply(ctx context.Context, tx pgx.Tx, id string, m mutation) (int64, error) {
	value, err := m.value()
	if err != nil {
		return 0, err
	}
	raw, err := json.Marshal(m)
	if err != nil {
		return 0, err
	}
	digest := sha256.Sum256(raw)
	var rev int64
	var previous []byte
	err = tx.QueryRow(ctx, "SELECT digest,revision FROM receipts WHERE profile_id=$1 AND mutation=$2", id, m.Key).Scan(&previous, &rev)
	if err == nil {
		if !bytes.Equal(previous, digest[:]) {
			return 0, conflict
		}
		return rev, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	err = tx.QueryRow(ctx, "SELECT revision FROM entries WHERE profile_id=$1 AND kind=$2 AND item=$3", id, m.Kind, m.Item).Scan(&rev)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	if rev != m.Base {
		return 0, conflict
	}
	if err = tx.QueryRow(ctx, "UPDATE profiles SET revision=revision+1 WHERE id=$1 RETURNING revision", id).Scan(&rev); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO entries(profile_id,kind,item,value,revision) VALUES($1,$2,$3,$4,$5)
ON CONFLICT(profile_id,kind,item) DO UPDATE SET value=excluded.value,revision=excluded.revision,updated_at=excluded.updated_at`, id, m.Kind, m.Item, value, rev)
	if err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, "INSERT INTO receipts(profile_id,mutation,digest,revision) VALUES($1,$2,$3,$4)", id, m.Key, digest[:], rev)
	return rev, err
}

func (a *api) sync(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct{ Changes []mutation }
	if decode(r, &b) != nil || len(b.Changes) < 1 || len(b.Changes) > 32 {
		return nil, bad
	}
	ctx := r.Context()
	id := r.PathValue("profile")
	revs := make([]int64, 0, len(b.Changes))
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		for _, m := range b.Changes {
			rev, err := apply(ctx, tx, id, m)
			if err != nil {
				return err
			}
			revs = append(revs, rev)
		}
		return nil
	})
	return map[string][]int64{"revisions": revs}, err
}

var collectionItem = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9:._-]{0,89}$`)

type entry struct {
	Kind     string          `json:"kind"`
	Item     string          `json:"item"`
	Value    json.RawMessage `json:"value"`
	Revision int64           `json:"revision"`
	Updated  time.Time       `json:"updated"`
}

func (a *api) list(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	id := r.PathValue("profile")
	collection := r.PathValue("collection")
	switch collection {
	case "sync", "watchlist", "history", "continue", "preferences":
	default:
		return nil, missing
	}
	var after int64
	if s := r.URL.Query().Get("after"); s != "" {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n < 0 {
			return nil, bad
		}
		after = n
	}
	result := []entry{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, id); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT kind,item,value,revision,updated_at FROM entries WHERE profile_id=$1 AND revision>$2 AND
($3='sync' OR (value IS NOT NULL AND (kind=$3 OR (kind='progress' AND ($3='history' OR ($3='continue' AND value->>'completed'='false'))))))
ORDER BY revision LIMIT 51`, id, after, collection)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var e entry
			if err = rows.Scan(&e.Kind, &e.Item, &e.Value, &e.Revision, &e.Updated); err != nil {
				return err
			}
			result = append(result, e)
		}
		return rows.Err()
	})
	more := len(result) > 50
	if more {
		result = result[:50]
	}
	if len(result) > 0 {
		after = result[len(result)-1].Revision
	}
	return map[string]any{"entries": result, "cursor": after, "more": more}, err
}
