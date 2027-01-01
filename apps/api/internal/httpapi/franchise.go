package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type franchiseResponse struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Poster      string    `json:"poster,omitempty"`
	Backdrop    string    `json:"backdrop,omitempty"`
	Order       string    `json:"order"`
	Parts       []media   `json:"parts"`
	GeneratedAt time.Time `json:"generatedAt"`
}

func (c *catalogue) fetchCollection(ctx context.Context, id int, language string) (franchiseResponse, error) {
	var zero franchiseResponse
	if id <= 0 || id > 2147483647 {
		return zero, bad
	}
	path := "collection/" + strconv.Itoa(id) + "?language=" + language
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.themoviedb.org/3/"+path, nil)
	if err != nil {
		return zero, unavailable
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := c.client.Do(req)
	if err != nil {
		return zero, unavailable
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return zero, busy
	}
	if res.StatusCode != 200 {
		return zero, unavailable
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, (1<<20)+1))
	if err != nil || len(body) > 1<<20 {
		return zero, unavailable
	}
	var raw struct {
		ID           int        `json:"id"`
		Name         string     `json:"name"`
		PosterPath   string     `json:"poster_path"`
		BackdropPath string     `json:"backdrop_path"`
		Parts        []rawTitle `json:"parts"`
	}
	if json.Unmarshal(body, &raw) != nil || raw.ID != id || clean(raw.Name, 200) == "" || raw.Parts == nil {
		return zero, unavailable
	}
	out := franchiseResponse{ID: "tmdb:collection:" + strconv.Itoa(raw.ID), Name: clean(raw.Name, 200), Order: "release", Parts: []media{}}
	if imagePath.MatchString(raw.PosterPath) {
		out.Poster = raw.PosterPath
	}
	if imagePath.MatchString(raw.BackdropPath) {
		out.Backdrop = raw.BackdropPath
	}
	seen := map[int]bool{}
	for _, part := range raw.Parts {
		if len(out.Parts) >= 100 || part.ID <= 0 || part.ID > 2147483647 || seen[part.ID] || part.Adult {
			continue
		}
		seen[part.ID] = true
		if item, ok := normalize(part, "movie", false, language); ok {
			out.Parts = append(out.Parts, item)
		}
	}
	sort.SliceStable(out.Parts, func(i, j int) bool {
		a, b := out.Parts[i].Date, out.Parts[j].Date
		if a == "" && b == "" {
			return out.Parts[i].Name < out.Parts[j].Name
		}
		if a == "" {
			return false
		}
		if b == "" {
			return true
		}
		if a != b {
			return a < b
		}
		return out.Parts[i].Name < out.Parts[j].Name
	})
	return out, nil
}

func validFranchiseID(raw string) (int, bool) {
	id, err := strconv.Atoi(raw)
	return id, err == nil && id > 0 && id <= 2147483647
}

func (a *api) franchise(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	id, ok := validFranchiseID(r.PathValue("id"))
	if !ok {
		return nil, bad
	}
	signals, err := a.loadProfileSignals(ctx, u, r.PathValue("profile"))
	if err != nil {
		return nil, err
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("home:"+u.Account, 180) || !a.allow("tmdb", 600) {
		return nil, busy
	}
	language, err := normalizeQueryLanguage(r, "language", signals.Prefs.Language)
	if err != nil {
		return nil, err
	}
	value, err := a.tmdb.fetchCollection(ctx, id, language)
	if err != nil {
		return nil, err
	}
	if signals.Kids {
		value.Parts = a.tmdb.kidsFilter(ctx, value.Parts)
	}
	value.GeneratedAt = time.Now().UTC()
	return value, nil
}

func (a *api) publicFranchise(r *http.Request, _ db.AuthenticateRow) (any, error) {
	id, ok := validFranchiseID(r.PathValue("id"))
	if !ok {
		return nil, bad
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("public-tmdb:"+a.clientIP(r), 60) || !a.allow("public-tmdb", 240) {
		return nil, busy
	}
	language, err := normalizeQueryLanguage(r, "language", "en")
	if err != nil {
		return nil, err
	}
	value, err := a.tmdb.fetchCollection(r.Context(), id, language)
	if err != nil {
		return nil, err
	}
	value.GeneratedAt = time.Now().UTC()
	return value, nil
}
