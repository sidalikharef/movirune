package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type providerDef struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"`
	Category    string   `json:"category"`
	Description string   `json:"description"`
	Version     int      `json:"version"`
	Builtin     bool     `json:"builtin"`
	Categories  []string `json:"categories,omitempty"`
}
type providerState struct {
	providerDef
	Enabled   bool   `json:"enabled"`
	Installed bool   `json:"installed"`
	Removed   bool   `json:"removed"`
	Source    string `json:"source"`
}

var builtinProviders = []providerDef{
	{ID: "tmdb", Name: "TMDB discovery", Kind: "metadata", Category: "movies", Description: "TMDB movie and TV metadata through the Movirune account service. Requires a server TMDB token. No credentials are exposed to the client.", Version: 1, Builtin: true, Categories: []string{"movies", "tv", "anime", "documentaries", "kids", "international"}},
	{ID: "tvmaze", Name: "TVmaze series", Kind: "metadata", Category: "tv", Description: "Public TVmaze series metadata search through the Movirune account service. Metadata only.", Version: 1, Builtin: true, Categories: []string{"tv"}},
	{ID: "local-media", Name: "Personal media", Kind: "library", Category: "personal", Description: "Local files you choose on this device. Paths stay local and are never uploaded by default.", Version: 1, Builtin: true, Categories: []string{"personal"}},
}

var categoryLabels = []struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}{
	{ID: "movies", Label: "Movies"},
	{ID: "tv", Label: "Television shows"},
	{ID: "anime", Label: "Anime"},
	{ID: "sports", Label: "Sports"},
	{ID: "documentaries", Label: "Documentaries"},
	{ID: "kids", Label: "Kids and family"},
	{ID: "international", Label: "International entertainment"},
	{ID: "personal", Label: "Personal media"},
}

func builtinByID(id string) (providerDef, bool) {
	for _, p := range builtinProviders {
		if p.ID == id {
			return p, true
		}
	}
	return providerDef{}, false
}

func ensureBuiltinProviders(ctx context.Context, tx pgx.Tx, profileID string) error {
	for i, p := range builtinProviders {
		enabled := p.ID != "tvmaze" // tmdb/local enabled by default when available; tvmaze remains opt-in search connector but installed
		// preserve existing tvmaze install state if present
		if p.ID == "tvmaze" {
			var tvEnabled bool
			err := tx.QueryRow(ctx, "SELECT enabled FROM discovery_addons WHERE profile_id=$1 AND addon='tvmaze'", profileID).Scan(&tvEnabled)
			if err == nil {
				enabled = tvEnabled
			} else if !errorsIsNoRows(err) {
				return err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO profile_providers(profile_id,provider,enabled,version,source,category,position,removed)
VALUES($1,$2,$3,$4,'builtin',$5,$6,false)
ON CONFLICT(profile_id,provider) DO NOTHING`, profileID, p.ID, enabled, p.Version, p.Category, i)
		if err != nil {
			return err
		}
		// version bump keeps metadata current but preserves user choice
		_, err = tx.Exec(ctx, `UPDATE profile_providers SET version=$3,category=$4,source='builtin'
WHERE profile_id=$1 AND provider=$2 AND version < $3`, profileID, p.ID, p.Version, p.Category)
		if err != nil {
			return err
		}
	}
	return nil
}

func errorsIsNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }

type providerRow struct {
	Provider string `json:"provider"`
	Enabled  bool   `json:"enabled"`
	Removed  bool   `json:"removed"`
	Version  int    `json:"version"`
	Source   string `json:"source"`
	Category string `json:"category"`
	Position int    `json:"position"`
}

func (a *api) providers(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx, id := r.Context(), r.PathValue("profile")
	switch r.Method {
	case "GET":
		rows := []providerState{}
		err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			if err := authorize(ctx, tx, u, id); err != nil {
				return err
			}
			if err := ensureBuiltinProviders(ctx, tx, id); err != nil {
				return err
			}
			rs, err := tx.Query(ctx, `SELECT provider,enabled,removed,version,source,category,position FROM profile_providers WHERE profile_id=$1 ORDER BY removed, position, provider`, id)
			if err != nil {
				return err
			}
			defer rs.Close()
			seen := map[string]bool{}
			for rs.Next() {
				var row providerRow
				if err := rs.Scan(&row.Provider, &row.Enabled, &row.Removed, &row.Version, &row.Source, &row.Category, &row.Position); err != nil {
					return err
				}
				seen[row.Provider] = true
				def, ok := builtinByID(row.Provider)
				state := providerState{Enabled: row.Enabled && !row.Removed, Installed: !row.Removed, Removed: row.Removed, Source: row.Source}
				if ok {
					state.providerDef = def
				} else {
					state.providerDef = providerDef{ID: row.Provider, Name: row.Provider, Kind: "community", Category: row.Category, Version: row.Version, Builtin: false, Categories: []string{row.Category}}
				}
				state.Version = row.Version
				state.Category = row.Category
				state.Source = row.Source
				rows = append(rows, state)
			}
			if err := rs.Err(); err != nil {
				return err
			}
			// include any future builtins not yet in DB (shouldn't happen after ensure)
			for _, p := range builtinProviders {
				if !seen[p.ID] {
					rows = append(rows, providerState{providerDef: p, Enabled: p.ID != "tvmaze", Installed: true, Source: "builtin"})
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		return map[string]any{"providers": rows, "categories": categoryLabels}, nil
	case "POST":
		var input struct {
			Provider string `json:"provider"`
			Enabled  *bool  `json:"enabled"`
			Removed  *bool  `json:"removed"`
		}
		if decode(r, &input) != nil || !keyPattern.MatchString(strings.TrimSpace(input.Provider)) || (input.Enabled == nil && input.Removed == nil) {
			return nil, bad
		}
		input.Provider = strings.TrimSpace(input.Provider)
		if _, ok := builtinByID(input.Provider); !ok {
			// only builtins manageable here for now; community uses existing endpoint
			return nil, missing
		}
		err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			if err := authorize(ctx, tx, u, id); err != nil {
				return err
			}
			if err := ensureBuiltinProviders(ctx, tx, id); err != nil {
				return err
			}
			if input.Removed != nil {
				val := *input.Removed
				if _, err := tx.Exec(ctx, `UPDATE profile_providers SET removed=$3, enabled=CASE WHEN $3 THEN false ELSE enabled END, updated_at=now() WHERE profile_id=$1 AND provider=$2`, id, input.Provider, val); err != nil {
					return err
				}
			}
			if input.Enabled != nil {
				if _, err := tx.Exec(ctx, `UPDATE profile_providers SET enabled=$3, removed=false, updated_at=now() WHERE profile_id=$1 AND provider=$2`, id, input.Provider, *input.Enabled); err != nil {
					return err
				}
			}
			if input.Provider == "tvmaze" {
				if input.Removed != nil && *input.Removed {
					if _, err := tx.Exec(ctx, "DELETE FROM discovery_addons WHERE profile_id=$1 AND addon='tvmaze'", id); err != nil {
						return err
					}
				} else {
					_, err := tx.Exec(ctx, `INSERT INTO discovery_addons(profile_id,addon,enabled)
SELECT profile_id,'tvmaze',enabled FROM profile_providers WHERE profile_id=$1 AND provider='tvmaze' AND NOT removed
ON CONFLICT(profile_id,addon) DO UPDATE SET enabled=excluded.enabled`, id)
					if err != nil {
						return err
					}
				}
			}
			return nil
		})
		return nil, err
	default:
		return nil, bad
	}
}
