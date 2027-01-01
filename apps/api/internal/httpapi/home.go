package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

const shelfPageSize = 20

type shelfProgress struct {
	Key          string `json:"key"`
	Position     int64  `json:"position"`
	Duration     int64  `json:"duration"`
	Completed    bool   `json:"completed"`
	Series       string `json:"series,omitempty"`
	Season       *int   `json:"season,omitempty"`
	Episode      *int   `json:"episode,omitempty"`
	EpisodeName  string `json:"episodeName,omitempty"`
	EpisodeStill string `json:"episodeStill,omitempty"`
	EpisodeDate  string `json:"episodeDate,omitempty"`
	Runtime      int    `json:"runtime,omitempty"`
}

type shelfPagination struct {
	Page   int    `json:"page"`
	More   bool   `json:"more"`
	Cursor string `json:"cursor,omitempty"`
}

type shelf struct {
	ID          string                          `json:"id"`
	TitleKey    string                          `json:"titleKey"`
	Title       string                          `json:"title"`
	Type        string                          `json:"type"`
	Reason      *recommendationReason           `json:"reason,omitempty"`
	Items       []media                         `json:"items"`
	ItemReasons map[string]recommendationReason `json:"itemReasons,omitempty"`
	Progress    map[string]shelfProgress        `json:"progress,omitempty"`
	Pagination  shelfPagination                 `json:"pagination"`
	RefreshedAt time.Time                       `json:"refreshedAt"`
}

type shelfDescriptor struct {
	ID       string                `json:"id"`
	TitleKey string                `json:"titleKey"`
	Title    string                `json:"title"`
	Type     string                `json:"type"`
	Reason   *recommendationReason `json:"reason,omitempty"`
}

type homeResponse struct {
	ProfileRevision int64                 `json:"profileRevision"`
	Locale          string                `json:"locale"`
	GeneratedAt     time.Time             `json:"generatedAt"`
	Hero            *media                `json:"hero,omitempty"`
	HeroReason      *recommendationReason `json:"heroReason,omitempty"`
	Featured        []media               `json:"featured"`
	Shelves         []shelfDescriptor     `json:"shelves"`
	ColdStart       bool                  `json:"coldStart"`
}

type shelfResponse struct {
	Shelf           shelf     `json:"shelf"`
	ProfileRevision int64     `json:"profileRevision"`
	Locale          string    `json:"locale"`
	GeneratedAt     time.Time `json:"generatedAt"`
}

type homeShelvesResponse struct {
	Shelves         []shelf   `json:"shelves"`
	ProfileRevision int64     `json:"profileRevision"`
	Locale          string    `json:"locale"`
	GeneratedAt     time.Time `json:"generatedAt"`
}

type recommendationsResponse struct {
	Items           []media                         `json:"items"`
	ItemReasons     map[string]recommendationReason `json:"itemReasons,omitempty"`
	NextCursor      string                          `json:"nextCursor,omitempty"`
	ProfileRevision int64                           `json:"profileRevision"`
	Locale          string                          `json:"locale"`
	GeneratedAt     time.Time                       `json:"generatedAt"`
}

type progressSignal struct {
	Key      string
	Value    progress
	Revision int64
}

type statsSignal struct {
	ID       string
	Revision int64
}

type profileSignals struct {
	Revision          int64
	Kids              bool
	MaxAge            int
	InterfaceLanguage string
	Prefs             preferences
	Progress          []progressSignal
	Watchlist         []statsSignal
	Favorites         []statsSignal
	Feedback          map[string]string
}

type homeContext struct {
	Key         string
	ProfileID   string
	Revision    int64
	Language    string
	Locale      string
	Kids        bool
	Signals     profileSignals
	Weights     recommendationWeights
	Taste       tasteProfile
	Anchors     []media
	Candidates  []scoredCandidate
	Hero        *media
	HeroReason  *recommendationReason
	Featured    []media
	Descriptors []shelfDescriptor
	Related     map[string][]media
	Expires     time.Time
	mu          sync.Mutex
	claims      map[string]string
	shelfCache  map[string]shelf
	hidden      map[string]bool
}

type homeCache struct {
	mu      sync.Mutex
	entries map[string]*homeContext
	max     int
	ttl     time.Duration
}

func newHomeCache() *homeCache {
	return &homeCache{entries: map[string]*homeContext{}, max: 128, ttl: 3 * time.Minute}
}

func (c *homeCache) get(key string, now time.Time) *homeContext {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok || !now.Before(entry.Expires) {
		if ok {
			delete(c.entries, key)
		}
		return nil
	}
	return entry
}

func (c *homeCache) put(key string, entry *homeContext, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= c.max {
		for existing, value := range c.entries {
			if !now.Before(value.Expires) {
				delete(c.entries, existing)
			}
		}
		for len(c.entries) >= c.max {
			var oldest string
			var oldestExpiry time.Time
			for existing, value := range c.entries {
				if oldest == "" || value.Expires.Before(oldestExpiry) {
					oldest, oldestExpiry = existing, value.Expires
				}
			}
			if oldest == "" {
				break
			}
			delete(c.entries, oldest)
		}
	}
	entry.Expires = now.Add(c.ttl)
	c.entries[key] = entry
}

func (a *api) homeContext(ctx context.Context, signals profileSignals, profileID, language, locale string) (*homeContext, error) {
	key := strings.Join([]string{profileID, language, locale, strconv.FormatInt(signals.Revision, 10), strconv.FormatBool(signals.Kids)}, "|")
	if cached := a.homeCache.get(key, time.Now()); cached != nil {
		return cached, nil
	}
	built, err := a.buildHomeContext(ctx, signals, profileID, language, locale, key)
	if err != nil {
		return nil, err
	}
	a.homeCache.put(key, built, time.Now())
	return built, nil
}

func (a *api) loadProfileSignals(ctx context.Context, u db.AuthenticateRow, profileID string) (profileSignals, error) {
	var signals profileSignals
	signals.Feedback = map[string]string{}
	signals.Prefs = preferences{Language: "en", Audio: "en", Subtitles: "off"}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		if err := ensureBuiltinProviders(ctx, tx, profileID); err != nil {
			return err
		}
		var kind string
		var enabled bool
		err := tx.QueryRow(ctx, `SELECT p.revision,p.system_kind,p.max_age,coalesce(pp.enabled AND NOT pp.removed,false)
FROM profiles p LEFT JOIN profile_providers pp ON pp.profile_id=p.id AND pp.provider='tmdb'
WHERE p.id=$1 AND p.account_id=$2`, profileID, u.Account).Scan(&signals.Revision, &kind, &signals.MaxAge, &enabled)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if !enabled {
			return failure{403, "provider_disabled"}
		}
		signals.Kids = kind == "kids" || (signals.MaxAge > 0 && signals.MaxAge <= 12)
		rows, err := tx.Query(ctx, `SELECT kind,item,value,revision FROM entries
WHERE profile_id=$1 AND value IS NOT NULL AND kind IN ('progress','watchlist','favorite','preferences')
ORDER BY revision DESC`, profileID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var kind, item string
			var raw []byte
			var revision int64
			if err := rows.Scan(&kind, &item, &raw, &revision); err != nil {
				return err
			}
			switch kind {
			case "preferences":
				var prefs preferences
				if json.Unmarshal(raw, &prefs) == nil {
					signals.Prefs = prefs
				}
			case "progress":
				var value progress
				if json.Unmarshal(raw, &value) == nil {
					signals.Progress = append(signals.Progress, progressSignal{Key: item, Value: value, Revision: revision})
				}
			case "watchlist":
				signals.Watchlist = append(signals.Watchlist, statsSignal{ID: item, Revision: revision})
			case "favorite":
				signals.Favorites = append(signals.Favorites, statsSignal{ID: item, Revision: revision})
			}
		}
		if err := rows.Err(); err != nil {
			return err
		}
		frows, err := tx.Query(ctx, `SELECT item,signal FROM recommendation_feedback WHERE profile_id=$1 ORDER BY updated_at DESC LIMIT 1000`, profileID)
		if err != nil {
			return err
		}
		defer frows.Close()
		for frows.Next() {
			var item, signal string
			if err := frows.Scan(&item, &signal); err != nil {
				return err
			}
			if parseFeedbackItem(item) {
				signals.Feedback[item] = signal
			}
		}
		return frows.Err()
	})
	if err != nil {
		return signals, err
	}
	signals.InterfaceLanguage = signals.Prefs.InterfaceLanguage
	if !lang.MatchString(signals.InterfaceLanguage) {
		signals.InterfaceLanguage = "en"
	}
	if signals.Prefs.Language == "" {
		signals.Prefs.Language = "en"
	}
	return signals, nil
}

func parseFeedbackItem(item string) bool {
	if len(item) > 40 || !strings.HasPrefix(item, "tmdb:") {
		return false
	}
	parent, _, _, ok := parseMediaID(item)
	return ok && parent == item
}

func normalizeQueryLanguage(r *http.Request, name, fallback string) (string, error) {
	value := strings.ToLower(strings.TrimSpace(r.URL.Query().Get(name)))
	if value == "" {
		return fallback, nil
	}
	if !lang.MatchString(value) {
		return "", bad
	}
	return value, nil
}

func (a *api) home(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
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
	locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
	if err != nil {
		return nil, err
	}
	shelfID := strings.TrimSpace(r.URL.Query().Get("shelf"))
	if shelfID != "" && !validShelfID(shelfID) {
		return nil, bad
	}
	page := 1
	if raw := r.URL.Query().Get("page"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 500 {
			return nil, bad
		}
		page = value
	}
	hc, err := a.homeContext(ctx, signals, r.PathValue("profile"), language, locale)
	if err != nil {
		return nil, err
	}
	if shelfID == "" {
		featured := append([]media(nil), hc.Featured...)
		if featured == nil {
			featured = []media{}
		}
		shelves := append([]shelfDescriptor(nil), hc.Descriptors...)
		if shelves == nil {
			shelves = []shelfDescriptor{}
		}
		var hero *media
		if hc.Hero != nil {
			copy := *hc.Hero
			hero = &copy
		}
		return homeResponse{
			ProfileRevision: hc.Revision, Locale: hc.Locale, GeneratedAt: time.Now().UTC(),
			Hero: hero, HeroReason: hc.HeroReason, Featured: featured, Shelves: shelves, ColdStart: hc.Taste.ColdStart,
		}, nil
	}
	if !hc.hasDescriptor(shelfID) {
		return nil, missing
	}
	built, err := a.buildShelf(ctx, hc, shelfID, page)
	if err != nil {
		return nil, err
	}
	return shelfResponse{Shelf: built, ProfileRevision: hc.Revision, Locale: hc.Locale, GeneratedAt: time.Now().UTC()}, nil
}

func validShelfID(value string) bool {
	if len(value) < 1 || len(value) > 64 {
		return false
	}
	for _, r := range value {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}

func (hc *homeContext) hasDescriptor(id string) bool {
	for _, descriptor := range hc.Descriptors {
		if descriptor.ID == id {
			return true
		}
	}
	return false
}

func (a *api) recommendations(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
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
	locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
	if err != nil {
		return nil, err
	}
	offset := 0
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 || value > 200 {
			return nil, bad
		}
		offset = value
	}
	hc, err := a.homeContext(ctx, signals, r.PathValue("profile"), language, locale)
	if err != nil {
		return nil, err
	}
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	if kind != "" && kind != "movie" && kind != "tv" && kind != "anime" {
		return nil, bad
	}
	candidates := hc.Candidates
	if kind != "" {
		candidates = make([]scoredCandidate, 0, len(hc.Candidates))
		for _, candidate := range hc.Candidates {
			media := candidate.Media
			isTV := strings.HasPrefix(media.ID, "tmdb:tv:")
			switch kind {
			case "movie":
				if isTV || media.Anime {
					continue
				}
			case "tv":
				if !isTV || media.Anime {
					continue
				}
			case "anime":
				if !media.Anime {
					continue
				}
			}
			candidates = append(candidates, candidate)
		}
	}
	items := []media{}
	reasons := map[string]recommendationReason{}
	end := min(len(candidates), offset+shelfPageSize)
	if offset < len(candidates) {
		for _, candidate := range candidates[offset:end] {
			items = append(items, candidate.Media)
			reasons[candidate.Media.ID] = candidate.Reason
		}
	}
	next := ""
	if end < len(candidates) {
		next = strconv.Itoa(end)
	}
	return recommendationsResponse{Items: items, ItemReasons: reasons, NextCursor: next, ProfileRevision: hc.Revision, Locale: hc.Locale, GeneratedAt: time.Now().UTC()}, nil
}

func (a *api) upcoming(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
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
	locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
	if err != nil {
		return nil, err
	}
	hc, err := a.homeContext(ctx, signals, r.PathValue("profile"), language, locale)
	if err != nil {
		return nil, err
	}
	shelves := []shelf{}
	for _, id := range []string{"next-episodes", "recent-episodes"} {
		if !hc.hasDescriptor(id) {
			continue
		}
		built, err := a.buildShelf(ctx, hc, id, 1)
		if err != nil {
			return nil, err
		}
		shelves = append(shelves, built)
	}
	return homeShelvesResponse{Shelves: shelves, ProfileRevision: hc.Revision, Locale: hc.Locale, GeneratedAt: time.Now().UTC()}, nil
}

func (a *api) recommendationFeedback(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	if r.Method == http.MethodGet {
		signals, err := a.loadProfileSignals(ctx, u, profileID)
		if err != nil {
			return nil, err
		}
		return map[string]any{"feedback": signals.Feedback, "revision": signals.Revision}, nil
	}
	var body struct {
		Item   string `json:"item"`
		Signal string `json:"signal"`
		Reset  bool   `json:"reset"`
	}
	if decode(r, &body) != nil {
		return nil, bad
	}
	if body.Reset {
		if body.Item != "" || body.Signal != "" {
			return nil, bad
		}
	} else if !parseFeedbackItem(body.Item) || !validFeedbackSignal(body.Signal) {
		return nil, bad
	}
	if !a.allow("feedback:"+u.Account, 120) {
		return nil, busy
	}
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		if body.Reset {
			if _, err := tx.Exec(ctx, "DELETE FROM recommendation_feedback WHERE profile_id=$1", profileID); err != nil {
				return err
			}
		} else {
			if _, err := tx.Exec(ctx, `INSERT INTO recommendation_feedback(profile_id,item,signal,updated_at)
VALUES($1,$2,$3,now())
ON CONFLICT(profile_id,item) DO UPDATE SET signal=excluded.signal,updated_at=excluded.updated_at`, profileID, body.Item, body.Signal); err != nil {
				return err
			}
		}
		return tx.QueryRow(ctx, "UPDATE profiles SET revision=revision+1 WHERE id=$1 AND account_id=$2 RETURNING revision", profileID, u.Account).Scan(&revision)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "revision": revision}, nil
}

func validFeedbackSignal(value string) bool {
	switch value {
	case "like", "dislike", "not_interested", "hide":
		return true
	}
	return false
}

type discoveryQuery struct {
	Kind             string   `json:"kind"`
	Feed             string   `json:"feed"`
	Genre            int      `json:"genre,omitempty"`
	Genres           []int    `json:"genres,omitempty"`
	OriginalLanguage string   `json:"originalLanguage,omitempty"`
	Year             int      `json:"year,omitempty"`
	From             string   `json:"from,omitempty"`
	To               string   `json:"to,omitempty"`
	RuntimeMin       *int     `json:"runtimeMin,omitempty"`
	RuntimeMax       *int     `json:"runtimeMax,omitempty"`
	RatingMin        *float64 `json:"ratingMin,omitempty"`
	RatingMax        *float64 `json:"ratingMax,omitempty"`
	VoteMin          *int     `json:"voteMin,omitempty"`
	VoteCountMax     *int     `json:"voteCountMax,omitempty"`
	Sort             string   `json:"sort,omitempty"`
	Status           *int     `json:"status,omitempty"`
	OriginCountry    string   `json:"originCountry,omitempty"`
}

type discoveryDefinition struct {
	ID             string           `json:"id"`
	TitleKey       string           `json:"titleKey"`
	Title          string           `json:"title"`
	DescriptionKey string           `json:"descriptionKey,omitempty"`
	Query          discoveryQuery   `json:"query"`
	ExtraQueries   []discoveryQuery `json:"extraQueries,omitempty"`
}

func intPtr(v int) *int           { return &v }
func floatPtr(v float64) *float64 { return &v }

func discoveryDefinitions() ([]discoveryDefinition, []discoveryDefinition) {
	collections := []discoveryDefinition{
		{ID: "best-1990s", TitleKey: "discover.collection.best1990s", Title: "Best of the 1990s", DescriptionKey: "discover.collection.best1990s.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", From: "1990-01-01", To: "1999-12-31", VoteMin: intPtr(500), Sort: "vote_average.desc"}},
		{ID: "best-2000s", TitleKey: "discover.collection.best2000s", Title: "Best of the 2000s", DescriptionKey: "discover.collection.best2000s.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", From: "2000-01-01", To: "2009-12-31", VoteMin: intPtr(500), Sort: "vote_average.desc"}},
		{ID: "modern-scifi", TitleKey: "discover.collection.modernScifi", Title: "Modern science fiction", DescriptionKey: "discover.collection.modernScifi.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 878, From: "2010-01-01", VoteMin: intPtr(300), Sort: "popularity.desc"}},
		{ID: "psychological-thrillers", TitleKey: "discover.collection.psychologicalThrillers", Title: "Psychological thrillers", DescriptionKey: "discover.collection.psychologicalThrillers.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genres: []int{53, 9648}, VoteMin: intPtr(300), Sort: "vote_average.desc"}},
		{ID: "anime-essentials", TitleKey: "discover.collection.animeEssentials", Title: "Anime essentials", DescriptionKey: "discover.collection.animeEssentials.description", Query: discoveryQuery{Kind: "tv", Feed: "filter", Genre: 16, OriginalLanguage: "ja", VoteMin: intPtr(200), Sort: "vote_average.desc"}},
		{ID: "world-cinema", TitleKey: "discover.collection.worldCinema", Title: "World cinema", DescriptionKey: "discover.collection.worldCinema.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", OriginalLanguage: "fr", From: "2000-01-01", VoteMin: intPtr(500), Sort: "vote_average.desc"}, ExtraQueries: []discoveryQuery{
			{Kind: "movie", Feed: "filter", OriginalLanguage: "ko", From: "2000-01-01", VoteMin: intPtr(300), Sort: "vote_average.desc"},
			{Kind: "movie", Feed: "filter", OriginalLanguage: "ja", From: "2000-01-01", VoteMin: intPtr(300), Sort: "vote_average.desc"},
			{Kind: "movie", Feed: "filter", OriginalLanguage: "ar", From: "2000-01-01", VoteMin: intPtr(100), Sort: "vote_average.desc"},
		}},
		{ID: "korean-cinema", TitleKey: "discover.collection.koreanCinema", Title: "Korean cinema", DescriptionKey: "discover.collection.koreanCinema.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", OriginalLanguage: "ko", VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "arabic-cinema", TitleKey: "discover.collection.arabicCinema", Title: "Arabic cinema", DescriptionKey: "discover.collection.arabicCinema.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", OriginalLanguage: "ar", VoteMin: intPtr(30), Sort: "popularity.desc"}},
		{ID: "french-language-films", TitleKey: "discover.collection.frenchFilms", Title: "French-language films", DescriptionKey: "discover.collection.frenchFilms.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", OriginalLanguage: "fr", VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "underrated-scifi", TitleKey: "discover.collection.underratedScifi", Title: "Underrated science fiction", DescriptionKey: "discover.collection.underratedScifi.description", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 878, VoteMin: intPtr(100), VoteCountMax: intPtr(3000), RatingMin: floatPtr(6.5), Sort: "vote_average.desc"}},
	}
	moods := []discoveryDefinition{
		{ID: "feel-good", TitleKey: "discover.mood.feelGood", Title: "Feel Good", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 35, RatingMin: floatPtr(6.5), VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "mind-bending", TitleKey: "discover.mood.mindBending", Title: "Mind Bending", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genres: []int{878, 9648}, RatingMin: floatPtr(6.8), VoteMin: intPtr(100), Sort: "vote_average.desc"}},
		{ID: "dark-mysterious", TitleKey: "discover.mood.darkMysterious", Title: "Dark & Mysterious", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 53, RatingMin: floatPtr(6.8), VoteMin: intPtr(200), Sort: "vote_average.desc"}},
		{ID: "adrenaline-rush", TitleKey: "discover.mood.adrenalineRush", Title: "Adrenaline Rush", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 28, RatingMin: floatPtr(6), VoteMin: intPtr(200), Sort: "popularity.desc"}},
		{ID: "emotional-stories", TitleKey: "discover.mood.emotionalStories", Title: "Emotional Stories", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 18, RatingMin: floatPtr(7.2), VoteMin: intPtr(300), Sort: "vote_average.desc"}},
		{ID: "romantic-night", TitleKey: "discover.mood.romanticNight", Title: "Romantic Night", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 10749, RatingMin: floatPtr(6.3), VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "family-night", TitleKey: "discover.mood.familyNight", Title: "Family Night", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 10751, RatingMin: floatPtr(6), VoteMin: intPtr(50), Sort: "popularity.desc"}},
		{ID: "laugh-out-loud", TitleKey: "discover.mood.laughOutLoud", Title: "Laugh Out Loud", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 35, VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "late-night-horror", TitleKey: "discover.mood.lateNightHorror", Title: "Late Night Horror", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 27, RatingMin: floatPtr(5.5), VoteMin: intPtr(80), Sort: "popularity.desc"}},
		{ID: "epic-adventures", TitleKey: "discover.mood.epicAdventures", Title: "Epic Adventures", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 12, RuntimeMin: intPtr(110), RatingMin: floatPtr(6.8), VoteMin: intPtr(200), Sort: "popularity.desc"}},
		{ID: "sci-fi-worlds", TitleKey: "discover.mood.sciFiWorlds", Title: "Sci-Fi Worlds", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 878, RatingMin: floatPtr(6.5), VoteMin: intPtr(150), Sort: "popularity.desc"}},
		{ID: "relaxing-evening", TitleKey: "discover.mood.relaxingEvening", Title: "Relaxing Evening", Query: discoveryQuery{Kind: "movie", Feed: "filter", Genre: 99, RatingMin: floatPtr(6.5), VoteMin: intPtr(30), Sort: "popularity.desc"}},
		{ID: "crime-investigation", TitleKey: "discover.mood.crimeInvestigation", Title: "Crime & Investigation", Query: discoveryQuery{Kind: "tv", Feed: "filter", Genre: 80, RatingMin: floatPtr(7), VoteMin: intPtr(100), Sort: "popularity.desc"}},
		{ID: "short-and-sweet", TitleKey: "discover.mood.shortAndSweet", Title: "Short and Sweet", Query: discoveryQuery{Kind: "movie", Feed: "filter", RuntimeMax: intPtr(95), RatingMin: floatPtr(6.3), VoteMin: intPtr(100), Sort: "popularity.desc"}},
	}
	return collections, moods
}

func (a *api) discoverCollections(r *http.Request, u db.AuthenticateRow) (any, error) {
	signals, err := a.loadProfileSignals(r.Context(), u, r.PathValue("profile"))
	if err != nil {
		return nil, err
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("home:"+u.Account, 180) || !a.allow("tmdb", 600) {
		return nil, busy
	}
	locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
	if err != nil {
		return nil, err
	}
	collections, moods := discoveryDefinitions()
	for i := range collections {
		collections[i].Title = localizeText(locale, collections[i].TitleKey, collections[i].Title)
	}
	for i := range moods {
		moods[i].Title = localizeText(locale, moods[i].TitleKey, moods[i].Title)
	}
	return map[string]any{
		"collections": collections, "moods": moods,
		"profileRevision": signals.Revision, "locale": locale, "generatedAt": time.Now().UTC(),
	}, nil
}

func (a *api) profilePeople(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	signals, err := a.loadProfileSignals(ctx, u, r.PathValue("profile"))
	if err != nil {
		return nil, err
	}
	if signals.Kids {
		return nil, failure{403, "kids_content_blocked"}
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	var body struct {
		Query    string `json:"query"`
		Page     int    `json:"page"`
		Language string `json:"language"`
	}
	if r.Body != nil {
		if decode(r, &body) != nil && r.ContentLength != 0 {
			return nil, bad
		}
	}
	if len(body.Query) > 120 || body.Page < 0 || body.Page > 50 || body.Language != "" && !lang.MatchString(body.Language) {
		return nil, bad
	}
	if body.Page == 0 {
		body.Page = 1
	}
	if body.Language == "" {
		body.Language = signals.Prefs.Language
	}
	if !a.allow("home:"+u.Account, 180) || !a.allow("tmdb", 600) {
		return nil, busy
	}
	if strings.TrimSpace(body.Query) != "" {
		return a.tmdb.searchPeople(ctx, strings.TrimSpace(body.Query), body.Page, body.Language)
	}
	return a.tmdb.popularPeople(ctx, body.Language, body.Page)
}

func (a *api) buildHomeContext(ctx context.Context, signals profileSignals, profileID, language, locale, key string) (*homeContext, error) {
	hc := &homeContext{
		Key: key, ProfileID: profileID, Revision: signals.Revision, Language: language, Locale: locale,
		Kids: signals.Kids, Signals: signals, Weights: a.recWeights,
		Related: map[string][]media{}, claims: map[string]string{}, shelfCache: map[string]shelf{}, hidden: map[string]bool{},
	}
	for _, hidden := range signals.Prefs.Hidden {
		hc.hidden[hidden] = true
	}
	anchors, related, err := a.loadAnchors(ctx, hc)
	if err != nil {
		return nil, err
	}
	hc.Anchors = anchors
	hc.Related = related
	hc.Taste = buildTaste(signals, anchors)
	settleAnchors(&hc.Taste, anchors)
	queries := hc.candidateQueries()
	results, queryErr := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if queryErr != nil && len(results) == 0 {
		return nil, queryErr
	}
	seen := map[string]bool{}
	pool := []media{}
	for _, result := range results {
		for _, item := range result.Items {
			parent, _, _, ok := parseMediaID(item.ID)
			if !ok || seen[parent] {
				continue
			}
			seen[parent] = true
			pool = append(pool, item)
		}
	}
	for _, anchor := range anchors {
		for _, relatedItem := range anchor.Related {
			parent, _, _, ok := parseMediaID(relatedItem.ID)
			if !ok || seen[parent] {
				continue
			}
			seen[parent] = true
			pool = append(pool, relatedItem)
		}
	}
	filtered := hc.filterItems(pool, false)
	candidates := make([]scoredCandidate, 0, len(filtered))
	for _, item := range filtered {
		score, reason, anchorID := scoreRecommendation(item, hc.Taste, hc.Weights, signals.Feedback)
		candidates = append(candidates, scoredCandidate{Media: item, Score: score, Reason: reason, Related: anchorID})
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].Score != candidates[j].Score {
			return candidates[i].Score > candidates[j].Score
		}
		if (candidates[i].Media.Rating == nil) != (candidates[j].Media.Rating == nil) {
			return candidates[i].Media.Rating != nil
		}
		if candidates[i].Media.Rating != nil && *candidates[i].Media.Rating != *candidates[j].Media.Rating {
			return *candidates[i].Media.Rating > *candidates[j].Media.Rating
		}
		return candidates[i].Media.ID < candidates[j].Media.ID
	})
	hc.Candidates = diverseSelection(candidates, 80)
	if len(hc.Candidates) > 0 {
		hero := hc.Candidates[0].Media
		reason := hc.Candidates[0].Reason
		hc.Hero = &hero
		hc.HeroReason = &reason
		for _, candidate := range hc.Candidates[:min(5, len(hc.Candidates))] {
			hc.Featured = append(hc.Featured, candidate.Media)
		}
	}
	hc.Descriptors = hc.buildDescriptors()
	return hc, nil
}

func (a *api) loadAnchors(ctx context.Context, hc *homeContext) ([]media, map[string][]media, error) {
	ids := []string{}
	add := func(raw string) {
		parent, _, _, ok := parseMediaID(raw)
		if !ok || !strings.HasPrefix(parent, "tmdb:") {
			return
		}
		for _, existing := range ids {
			if existing == parent {
				return
			}
		}
		if len(ids) < 3 {
			ids = append(ids, parent)
		}
	}
	for _, row := range hc.Signals.Progress {
		add(row.Key)
	}
	for _, row := range hc.Signals.Watchlist {
		add(row.ID)
	}
	for _, row := range hc.Signals.Favorites {
		add(row.ID)
	}
	queries := make([]lookup, 0, len(ids))
	for _, id := range ids {
		_, kind, number, ok := parseMediaID(id)
		if !ok {
			continue
		}
		numberValue, _ := strconv.Atoi(number)
		queries = append(queries, lookup{Kind: kind, Feed: "details", ID: numberValue, Page: 1, Language: hc.Language})
	}
	if len(queries) == 0 {
		return nil, map[string][]media{}, nil
	}
	results, err := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if err != nil && len(results) == 0 {
		return nil, map[string][]media{}, err
	}
	anchors := []media{}
	related := map[string][]media{}
	for _, result := range results {
		if len(result.Items) == 0 {
			continue
		}
		anchor := result.Items[0]
		anchors = append(anchors, anchor)
		related[anchor.ID] = append([]media(nil), anchor.Related...)
	}
	return anchors, related, nil
}

func (hc *homeContext) candidateQueries() []lookup {
	queries := []lookup{}
	if hc.Taste.ColdStart {
		queries = append(queries,
			lookup{Kind: "movie", Feed: "trending_day", Page: 1, Language: hc.Language},
			lookup{Kind: "tv", Feed: "trending_day", Page: 1, Language: hc.Language},
			lookup{Kind: "movie", Feed: "popular", Page: 1, Language: hc.Language},
			lookup{Kind: "tv", Feed: "popular", Page: 1, Language: hc.Language},
			lookup{Kind: "movie", Feed: "recent", Page: 1, Language: hc.Language},
		)
	} else {
		primary := hc.Taste.PrimaryKind
		secondary := "tv"
		if primary == "tv" {
			secondary = "movie"
		}
		queries = append(queries,
			lookup{Kind: primary, Feed: "trending_day", Page: 1, Language: hc.Language},
			lookup{Kind: secondary, Feed: "trending_day", Page: 1, Language: hc.Language},
			lookup{Kind: "movie", Feed: "recent", Page: 1, Language: hc.Language},
			lookup{Kind: primary, Feed: "popular", Page: 1, Language: hc.Language},
		)
		genresAdded := 0
		for _, genre := range topGenres(hc.Taste, 3) {
			if genre == "anime" {
				queries = append(queries, lookup{Kind: "tv", Feed: "filter", Genre: 16, OriginalLanguage: "ja", Sort: "popularity.desc", Page: 1, Language: hc.Language, VoteMin: intPtr(20)})
				genresAdded++
				continue
			}
			id, ok := knownGenreID(genre)
			if !ok {
				continue
			}
			queries = append(queries, lookup{Kind: primary, Feed: "filter", Genre: id, Sort: "popularity.desc", Page: 1, Language: hc.Language, VoteMin: intPtr(20)})
			genresAdded++
			if genresAdded >= 2 {
				break
			}
		}
		preferred := ""
		if len(hc.Signals.Prefs.PreferredLanguages) > 0 {
			preferred = hc.Signals.Prefs.PreferredLanguages[0]
		} else if hc.Signals.Prefs.Language != "" {
			preferred = hc.Signals.Prefs.Language
		}
		if preferred != "" && lang.MatchString(preferred) {
			queries = append(queries, lookup{Kind: primary, Feed: "filter", OriginalLanguage: preferred, Sort: "popularity.desc", Page: 1, Language: hc.Language, VoteMin: intPtr(20)})
		}
	}
	if hc.Kids {
		if len(queries) > 4 {
			queries = queries[:4]
		}
	}
	return queries
}

func topGenres(taste tasteProfile, limit int) []string {
	type entry struct {
		key   string
		value float64
	}
	entries := make([]entry, 0, len(taste.Genres))
	for key, value := range taste.Genres {
		entries = append(entries, entry{key, value})
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].value != entries[j].value {
			return entries[i].value > entries[j].value
		}
		return entries[i].key < entries[j].key
	})
	out := []string{}
	for _, item := range entries {
		if len(out) >= limit {
			break
		}
		out = append(out, item.key)
	}
	return out
}

func (hc *homeContext) buildDescriptors() []shelfDescriptor {
	now := time.Now()
	descriptors := []shelfDescriptor{}
	unfinished := hc.hasUnfinishedProgress()
	if unfinished {
		descriptors = append(descriptors, shelfDescriptor{ID: "continue-watching", TitleKey: "home.shelf.continueWatching", Title: hc.title("home.shelf.continueWatching", "Continue Watching"), Type: "continue_watching"})
	}
	descriptors = append(descriptors, shelfDescriptor{ID: "recommended-for-you", TitleKey: "home.shelf.recommended", Title: hc.title("home.shelf.recommended", "Recommended for You"), Type: "recommendation"})
	series := hc.seriesIDs()
	anchorName := hc.Taste.Anchor
	if anchorName == "" && len(hc.Anchors) > 0 {
		anchorName = hc.Anchors[0].Name
	}
	if anchorName != "" {
		reason := recommendationReason{Key: "because_watched", Value: anchorName}
		descriptors = append(descriptors, shelfDescriptor{ID: "because-you-watched", TitleKey: "home.shelf.becauseWatched", Title: hc.title("home.shelf.becauseWatched", "Because You Watched") + " " + anchorName, Type: "recommendation", Reason: &reason})
	}
	if len(series) > 0 {
		descriptors = append(descriptors, shelfDescriptor{ID: "next-episodes", TitleKey: "home.shelf.nextEpisodes", Title: hc.title("home.shelf.nextEpisodes", "Your Next Episodes"), Type: "upcoming_episodes"})
		descriptors = append(descriptors, shelfDescriptor{ID: "recent-episodes", TitleKey: "home.shelf.recentEpisodes", Title: hc.title("home.shelf.recentEpisodes", "Recently Released Episodes"), Type: "recent_episodes"})
	}
	if len(hc.Signals.Watchlist) > 0 {
		descriptors = append(descriptors, shelfDescriptor{ID: "from-watchlist", TitleKey: "home.shelf.fromWatchlist", Title: hc.title("home.shelf.fromWatchlist", "From Your Watchlist"), Type: "list", Reason: &recommendationReason{Key: "watchlist"}})
	}
	if hc.Taste.TopGenre != "" {
		label := hc.Taste.GenreLabels[hc.Taste.TopGenre]
		if label == "" {
			label = hc.Taste.TopGenre
		}
		reason := recommendationReason{Key: "genre_interest", Value: label}
		descriptors = append(descriptors, shelfDescriptor{ID: "favorite-genres", TitleKey: "home.shelf.favoriteGenres", Title: hc.title("home.shelf.favoriteGenres", "Your Favorite Genres"), Type: "list", Reason: &reason})
	}
	preferred := hc.preferredLanguage()
	if preferred != "" {
		reason := recommendationReason{Key: "preferred_language"}
		descriptors = append(descriptors, shelfDescriptor{ID: "preferred-language", TitleKey: "home.shelf.preferredLanguage", Title: hc.title("home.shelf.preferredLanguage", "Popular in Your Preferred Language"), Type: "list", Reason: &reason})
	}
	if hc.Taste.Genres["animation"] > 0 || hc.Taste.GenreLabels["animation"] != "" {
		descriptors = append(descriptors, shelfDescriptor{ID: "anime-picks", TitleKey: "home.shelf.animePicks", Title: hc.title("home.shelf.animePicks", "Anime Picks"), Type: "list", Reason: &recommendationReason{Key: "anime_interest"}})
	}
	descriptors = append(descriptors,
		shelfDescriptor{ID: "trending-today", TitleKey: "home.shelf.trendingToday", Title: hc.title("home.shelf.trendingToday", "Trending Today"), Type: "list", Reason: &recommendationReason{Key: "trending"}},
		shelfDescriptor{ID: "popular-week", TitleKey: "home.shelf.popularWeek", Title: hc.title("home.shelf.popularWeek", "Popular This Week"), Type: "list", Reason: &recommendationReason{Key: "popular"}},
		shelfDescriptor{ID: "new-movies", TitleKey: "home.shelf.newMovies", Title: hc.title("home.shelf.newMovies", "Newly Released Movies"), Type: "list", Reason: &recommendationReason{Key: "new_release"}},
		shelfDescriptor{ID: "coming-soon", TitleKey: "home.shelf.comingSoon", Title: hc.title("home.shelf.comingSoon", "Coming Soon"), Type: "list", Reason: &recommendationReason{Key: "upcoming"}},
		shelfDescriptor{ID: "hidden-gems", TitleKey: "home.shelf.hiddenGems", Title: hc.title("home.shelf.hiddenGems", "Hidden Gems"), Type: "list", Reason: &recommendationReason{Key: "hidden_gem"}},
	)
	if hc.Kids || hc.Taste.Genres["family"] > 0 || hc.Taste.GenreLabels["family"] != "" {
		descriptors = append(descriptors, shelfDescriptor{ID: "family-night", TitleKey: "home.shelf.familyNight", Title: hc.title("home.shelf.familyNight", "Family Night"), Type: "list", Reason: &recommendationReason{Key: "family_night"}})
	}
	if len(hc.Signals.Favorites) > 0 {
		descriptors = append(descriptors, shelfDescriptor{ID: "rediscover-favorites", TitleKey: "home.shelf.rediscoverFavorites", Title: hc.title("home.shelf.rediscoverFavorites", "Rediscover Your Favorites"), Type: "list", Reason: &recommendationReason{Key: "favorite"}})
	}
	descriptors = append(descriptors,
		shelfDescriptor{ID: "quick-watches", TitleKey: "home.shelf.quickWatches", Title: hc.title("home.shelf.quickWatches", "Quick Watches under 90 minutes"), Type: "list", Reason: &recommendationReason{Key: "quick_watch"}},
		shelfDescriptor{ID: "weekend-cinema", TitleKey: "home.shelf.weekendCinema", Title: hc.title("home.shelf.weekendCinema", "Weekend Cinema"), Type: "list", Reason: &recommendationReason{Key: "weekend_cinema"}},
	)
	if hc.Kids {
		allowed := map[string]bool{"continue-watching": true, "recommended-for-you": true, "next-episodes": true, "recent-episodes": true, "favorite-genres": true, "anime-picks": true, "trending-today": true, "new-movies": true, "family-night": true, "quick-watches": true}
		filtered := []shelfDescriptor{}
		for _, d := range descriptors {
			if allowed[d.ID] {
				filtered = append(filtered, d)
			}
		}
		descriptors = filtered
	}
	order := map[string]int{"continue-watching": 0, "recommended-for-you": 1, "next-episodes": 2, "because-you-watched": 3, "from-watchlist": 4, "favorite-genres": 5, "preferred-language": 6, "trending-today": 7, "popular-week": 8, "new-movies": 9, "recent-episodes": 10, "coming-soon": 11, "anime-picks": 12, "family-night": 13, "hidden-gems": 14, "rediscover-favorites": 15, "quick-watches": 16, "weekend-cinema": 17}
	if now.Weekday() == time.Friday || now.Weekday() == time.Saturday || now.Weekday() == time.Sunday {
		order["weekend-cinema"] = 6
	}
	sort.SliceStable(descriptors, func(i, j int) bool { return order[descriptors[i].ID] < order[descriptors[j].ID] })
	return descriptors
}

func (hc *homeContext) title(key, fallback string) string {
	return localizeText(hc.Locale, key, fallback)
}

func (hc *homeContext) hasUnfinishedProgress() bool {
	for _, row := range hc.Signals.Progress {
		if row.Value.Position > 0 && row.Value.Duration > 0 && !row.Value.Completed && row.Value.Position < row.Value.Duration {
			if _, _, _, ok := parseMediaID(row.Key); ok {
				return true
			}
		}
	}
	return false
}

func (hc *homeContext) preferredLanguage() string {
	if len(hc.Signals.Prefs.PreferredLanguages) > 0 {
		return hc.Signals.Prefs.PreferredLanguages[0]
	}
	if hc.Signals.Prefs.Language != "" && lang.MatchString(hc.Signals.Prefs.Language) {
		return hc.Signals.Prefs.Language
	}
	return ""
}

func (hc *homeContext) seriesIDs() []string {
	found := map[string]bool{}
	out := []string{}
	add := func(raw string) {
		parent, kind, _, ok := parseMediaID(raw)
		if !ok || kind != "tv" || found[parent] {
			return
		}
		found[parent] = true
		out = append(out, parent)
	}
	for _, row := range hc.Signals.Progress {
		add(row.Key)
	}
	for _, row := range hc.Signals.Watchlist {
		add(row.ID)
	}
	for _, row := range hc.Signals.Favorites {
		add(row.ID)
	}
	return out
}

func (hc *homeContext) filterItems(items []media, allowCompleted bool) []media {
	out := []media{}
	seen := map[string]bool{}
	for _, item := range items {
		parent, _, _, ok := parseMediaID(item.ID)
		if !ok || seen[parent] {
			continue
		}
		if hc.hidden[parent] || hc.hidden[item.ID] {
			continue
		}
		if signal, ok := hc.Signals.Feedback[parent]; ok && feedbackExcluded(signal) {
			continue
		}
		if !allowCompleted && !hc.Taste.Rewatch && hc.Taste.Completed[parent] {
			continue
		}
		seen[parent] = true
		out = append(out, item)
	}
	return out
}

func (hc *homeContext) claimItems(shelfID string, items []media) []media {
	hc.mu.Lock()
	defer hc.mu.Unlock()
	out := make([]media, 0, len(items))
	for _, item := range items {
		parent, _, _, ok := parseMediaID(item.ID)
		if !ok {
			continue
		}
		owner, taken := hc.claims[parent]
		if taken && owner != shelfID {
			continue
		}
		hc.claims[parent] = shelfID
		out = append(out, item)
	}
	return out
}

func (hc *homeContext) cachedShelf(id string, page int) (shelf, bool) {
	hc.mu.Lock()
	defer hc.mu.Unlock()
	value, ok := hc.shelfCache[id+":"+strconv.Itoa(page)]
	return value, ok
}

func (hc *homeContext) storeShelf(value shelf) {
	hc.mu.Lock()
	defer hc.mu.Unlock()
	hc.shelfCache[value.ID+":"+strconv.Itoa(value.Pagination.Page)] = value
}

func (a *api) buildShelf(ctx context.Context, hc *homeContext, shelfID string, page int) (shelf, error) {
	if cached, ok := hc.cachedShelf(shelfID, page); ok {
		return cached, nil
	}
	descriptor := shelfDescriptor{}
	for _, item := range hc.Descriptors {
		if item.ID == shelfID {
			descriptor = item
			break
		}
	}
	created := shelf{
		ID: shelfID, TitleKey: descriptor.TitleKey, Title: descriptor.Title, Type: descriptor.Type,
		Reason: descriptor.Reason, Items: []media{}, Pagination: shelfPagination{Page: page}, RefreshedAt: time.Now().UTC(),
	}
	var err error
	switch shelfID {
	case "continue-watching":
		created.Items, created.Progress, err = a.buildContinueShelf(ctx, hc, page)
	case "recommended-for-you":
		created.Items, created.ItemReasons = buildRecommendationShelf(hc, page)
	case "because-you-watched":
		created = buildBecauseShelf(hc, created)
	case "next-episodes":
		created.Items, created.ItemReasons, created.Pagination.More, err = a.buildEpisodeShelf(ctx, hc, true)
	case "recent-episodes":
		created.Items, created.ItemReasons, created.Pagination.More, err = a.buildEpisodeShelf(ctx, hc, false)
	case "from-watchlist", "rediscover-favorites":
		created.Items, err = a.buildSavedShelf(ctx, hc, shelfID, page)
	default:
		created, err = a.buildFeedShelf(ctx, hc, shelfID, page, created)
	}
	if err != nil {
		return shelf{}, err
	}
	if created.Items == nil {
		created.Items = []media{}
	}
	created.Items = hc.claimItems(shelfID, created.Items)
	created.RefreshedAt = time.Now().UTC()
	hc.storeShelf(created)
	return created, nil
}

func buildRecommendationShelf(hc *homeContext, page int) ([]media, map[string]recommendationReason) {
	items := []media{}
	reasons := map[string]recommendationReason{}
	start := (page - 1) * shelfPageSize
	if start >= len(hc.Candidates) {
		return items, reasons
	}
	end := min(len(hc.Candidates), start+shelfPageSize)
	for _, candidate := range hc.Candidates[start:end] {
		items = append(items, candidate.Media)
		reasons[candidate.Media.ID] = candidate.Reason
	}
	return items, reasons
}

func buildBecauseShelf(hc *homeContext, base shelf) shelf {
	anchorID := ""
	if len(hc.Taste.Recent) > 0 {
		anchorID = hc.Taste.Recent[0].ID
	} else if len(hc.Anchors) > 0 {
		anchorID = hc.Anchors[0].ID
	}
	reason := recommendationReason{Key: "because_watched", Value: hc.Taste.Anchor}
	if reason.Value == "" && len(hc.Anchors) > 0 {
		reason.Value = hc.Anchors[0].Name
	}
	if reason.Value == "" {
		return base
	}
	base.Reason = &reason
	items := hc.filterItems(hc.Related[anchorID], false)
	if len(items) == 0 {
		for _, candidate := range hc.Candidates {
			if candidate.Reason.Key == "because_watched" {
				items = append(items, candidate.Media)
				if len(items) >= shelfPageSize {
					break
				}
			}
		}
	}
	if len(items) > shelfPageSize {
		items = items[:shelfPageSize]
	}
	base.Items = items
	base.ItemReasons = map[string]recommendationReason{}
	for _, item := range items {
		base.ItemReasons[item.ID] = reason
	}
	return base
}

func (a *api) buildFeedShelf(ctx context.Context, hc *homeContext, shelfID string, page int, base shelf) (shelf, error) {
	queries := hc.feedQueries(shelfID, page)
	if len(queries) == 0 {
		return base, nil
	}
	results, err := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if err != nil && len(results) == 0 {
		return shelf{}, err
	}
	base.Pagination.More = false
	combined := []media{}
	for i := range results {
		if results[i].More {
			base.Pagination.More = true
		}
	}
	maxLen := 0
	for _, result := range results {
		if len(result.Items) > maxLen {
			maxLen = len(result.Items)
		}
	}
	for index := 0; index < maxLen; index++ {
		for _, result := range results {
			if index < len(result.Items) {
				combined = append(combined, result.Items[index])
			}
		}
	}
	items := hc.filterItems(combined, false)
	if len(items) > shelfPageSize*2 && shelfID != "continue-watching" {
		items = items[:shelfPageSize*2]
	}
	if base.Reason != nil && base.Reason.Key == "genre_interest" && base.Reason.Value == "" {
		label := hc.Taste.GenreLabels[hc.Taste.TopGenre]
		base.Reason = &recommendationReason{Key: "genre_interest", Value: label}
	}
	base.Items = items
	if base.Reason != nil {
		base.ItemReasons = map[string]recommendationReason{}
		for _, item := range items {
			base.ItemReasons[item.ID] = *base.Reason
		}
	}
	if queries[0].Feed != "filter" {
		base.Pagination.Cursor = strconv.Itoa(page)
	}
	return base, nil
}

func (hc *homeContext) feedQueries(shelfID string, page int) []lookup {
	language := hc.Language
	switch shelfID {
	case "trending-today":
		return []lookup{
			{Kind: "movie", Feed: "trending_day", Page: page, Language: language},
			{Kind: "tv", Feed: "trending_day", Page: page, Language: language},
		}
	case "popular-week":
		return []lookup{
			{Kind: "movie", Feed: "trending", Page: page, Language: language},
			{Kind: "tv", Feed: "trending", Page: page, Language: language},
		}
	case "new-movies":
		return []lookup{{Kind: "movie", Feed: "recent", Page: page, Language: language, Region: hc.Signals.Prefs.Region}}
	case "coming-soon":
		today := time.Now().UTC().Format("2006-01-02")
		return []lookup{
			{Kind: "movie", Feed: "upcoming", Page: page, Language: language, Region: hc.Signals.Prefs.Region},
			{Kind: "tv", Feed: "filter", From: today, Sort: "popularity.desc", Page: page, Language: language, VoteMin: intPtr(5)},
		}
	case "hidden-gems":
		return []lookup{{Kind: "movie", Feed: "filter", Sort: "vote_average.desc", VoteMin: intPtr(100), VoteCountMax: intPtr(3000), RatingMin: floatPtr(7), From: "2000-01-01", Page: page, Language: language}}
	case "preferred-language":
		preferred := hc.preferredLanguage()
		if preferred == "" {
			return nil
		}
		return []lookup{{Kind: hc.Taste.PrimaryKind, Feed: "filter", OriginalLanguage: preferred, Sort: "popularity.desc", VoteMin: intPtr(20), Page: page, Language: language}}
	case "favorite-genres":
		id, ok := knownGenreID(hc.Taste.TopGenre)
		if !ok {
			return nil
		}
		return []lookup{{Kind: hc.Taste.PrimaryKind, Feed: "filter", Genre: id, Sort: "popularity.desc", VoteMin: intPtr(20), Page: page, Language: language}}
	case "anime-picks":
		return []lookup{{Kind: "tv", Feed: "filter", Genre: 16, OriginalLanguage: "ja", Sort: "popularity.desc", VoteMin: intPtr(20), Page: page, Language: language}}
	case "family-night":
		return []lookup{{Kind: "movie", Feed: "filter", Genre: 10751, Sort: "popularity.desc", VoteMin: intPtr(50), Page: page, Language: language}}
	case "quick-watches":
		return []lookup{{Kind: "movie", Feed: "filter", RuntimeMax: intPtr(90), Sort: "popularity.desc", VoteMin: intPtr(100), Page: page, Language: language}}
	case "weekend-cinema":
		return []lookup{{Kind: "movie", Feed: "filter", RuntimeMin: intPtr(120), From: "2000-01-01", Sort: "popularity.desc", VoteMin: intPtr(200), Page: page, Language: language}}
	}
	return nil
}

func (a *api) buildContinueShelf(ctx context.Context, hc *homeContext, page int) ([]media, map[string]shelfProgress, error) {
	type pending struct {
		parent   string
		kind     string
		number   int
		key      string
		value    progress
		season   *int
		episode  *int
		revision int64
	}
	latest := map[string]pending{}
	for _, row := range hc.Signals.Progress {
		parent, kind, numberText, ok := parseMediaID(row.Key)
		if !ok {
			continue
		}
		p := row.Value
		if p.Duration <= 0 || p.Position <= 0 || p.Position >= p.Duration || p.Completed {
			continue
		}
		season, episode := seasonEpisode(row.Key)
		existing, ok := latest[parent]
		if ok && existing.revision >= row.Revision {
			continue
		}
		number, _ := strconv.Atoi(numberText)
		latest[parent] = pending{parent: parent, kind: kind, number: number, key: row.Key, value: p, season: season, episode: episode, revision: row.Revision}
	}
	entries := make([]pending, 0, len(latest))
	for _, entry := range latest {
		entries = append(entries, entry)
	}
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].revision > entries[j].revision })
	start := (page - 1) * shelfPageSize
	if start >= len(entries) {
		return []media{}, map[string]shelfProgress{}, nil
	}
	entries = entries[start:min(len(entries), start+shelfPageSize)]
	queries := make([]lookup, 0, len(entries))
	for _, entry := range entries {
		queries = append(queries, lookup{Kind: entry.kind, Feed: "details", ID: entry.number, Page: 1, Language: hc.Language})
	}
	results, err := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if err != nil && len(results) == 0 {
		return nil, nil, err
	}
	items := []media{}
	progressMap := map[string]shelfProgress{}
	for i, result := range results {
		if i >= len(entries) || len(result.Items) == 0 {
			continue
		}
		item := result.Items[0]
		if item.ID != entries[i].parent {
			continue
		}
		items = append(items, item)
		progressMap[item.ID] = shelfProgress{
			Key: entries[i].key, Position: entries[i].value.Position, Duration: entries[i].value.Duration,
			Completed: entries[i].value.Completed, Series: entries[i].value.Series,
			Season: entries[i].season, Episode: entries[i].episode,
		}
	}
	return items, progressMap, nil
}

func (a *api) buildSavedShelf(ctx context.Context, hc *homeContext, shelfID string, page int) ([]media, error) {
	source := hc.Signals.Watchlist
	allowCompleted := false
	if shelfID == "rediscover-favorites" {
		source = hc.Signals.Favorites
		allowCompleted = true
	}
	ids := []string{}
	seen := map[string]bool{}
	for _, row := range source {
		parent, _, _, ok := parseMediaID(row.ID)
		if !ok || seen[parent] {
			continue
		}
		if signal, ok := hc.Signals.Feedback[parent]; ok && feedbackExcluded(signal) {
			continue
		}
		seen[parent] = true
		ids = append(ids, parent)
	}
	if page > 1 {
		return []media{}, nil
	}
	if len(ids) > shelfPageSize {
		ids = ids[:shelfPageSize]
	}
	queries := make([]lookup, 0, len(ids))
	for _, id := range ids {
		_, kind, number, ok := parseMediaID(id)
		if !ok {
			continue
		}
		n, _ := strconv.Atoi(number)
		queries = append(queries, lookup{Kind: kind, Feed: "details", ID: n, Page: 1, Language: hc.Language})
	}
	results, err := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if err != nil && len(results) == 0 {
		return nil, err
	}
	items := []media{}
	for _, result := range results {
		if len(result.Items) > 0 {
			items = append(items, result.Items[0])
		}
	}
	return hc.filterItems(items, allowCompleted), nil
}

func (a *api) buildEpisodeShelf(ctx context.Context, hc *homeContext, upcoming bool) ([]media, map[string]recommendationReason, bool, error) {
	seriesIDs := hc.seriesIDs()
	if len(seriesIDs) > 6 {
		seriesIDs = seriesIDs[:6]
	}
	if len(seriesIDs) == 0 {
		return []media{}, map[string]recommendationReason{}, false, nil
	}
	queries := make([]lookup, 0, len(seriesIDs))
	for _, id := range seriesIDs {
		_, kind, number, ok := parseMediaID(id)
		if !ok || kind != "tv" {
			continue
		}
		n, _ := strconv.Atoi(number)
		queries = append(queries, lookup{Kind: "tv", Feed: "details", ID: n, Page: 1, Language: hc.Language})
	}
	results, err := runLookups(ctx, a.tmdb, queries, hc.Kids)
	if err != nil && len(results) == 0 {
		return nil, nil, false, err
	}
	today := time.Now().UTC()
	type row struct {
		media media
		date  string
	}
	rows := []row{}
	for i, result := range results {
		if len(result.Items) == 0 || i >= len(seriesIDs) {
			continue
		}
		item := result.Items[0]
		if item.ID != seriesIDs[i] {
			continue
		}
		if upcoming {
			next, ok := a.nextEpisode(ctx, hc, item)
			if !ok {
				continue
			}
			copy := item
			copy.NextEpisode = &next
			copy.LastEpisode = nil
			rows = append(rows, row{media: copy, date: next.Date})
		} else {
			last := item.LastEpisode
			if last == nil || last.Date == "" || last.Date > today.Format("2006-01-02") {
				continue
			}
			date, err := time.Parse("2006-01-02", last.Date)
			if err != nil || today.Sub(date) > 45*24*time.Hour {
				continue
			}
			copy := item
			copy.LastEpisode = last
			copy.NextEpisode = nil
			rows = append(rows, row{media: copy, date: last.Date})
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if upcoming {
			if rows[i].date == "" {
				return false
			}
			if rows[j].date == "" {
				return true
			}
			return rows[i].date < rows[j].date
		}
		return rows[i].date > rows[j].date
	})
	items := []media{}
	reasons := map[string]recommendationReason{}
	key := "recent_episode"
	if upcoming {
		key = "upcoming_episode"
	}
	for _, row := range rows {
		if len(items) >= shelfPageSize {
			break
		}
		items = append(items, row.media)
		reason := recommendationReason{Key: key}
		if row.media.NextEpisode != nil && upcoming {
			reason.Value = "S" + strconv.Itoa(row.media.NextEpisode.Season) + " E" + strconv.Itoa(row.media.NextEpisode.Number)
		} else if row.media.LastEpisode != nil {
			reason.Value = "S" + strconv.Itoa(row.media.LastEpisode.Season) + " E" + strconv.Itoa(row.media.LastEpisode.Number)
		}
		reasons[row.media.ID] = reason
	}
	more := false
	return items, reasons, more, nil
}

func (a *api) nextEpisode(ctx context.Context, hc *homeContext, item media) (part, bool) {
	latestRevision := int64(-1)
	var latestSeason, latestEpisode int
	completed := false
	for _, row := range hc.Signals.Progress {
		parent, kind, _, ok := parseMediaID(row.Key)
		if !ok || kind != "tv" || parent != item.ID {
			continue
		}
		if row.Revision <= latestRevision {
			continue
		}
		season, episode := seasonEpisode(row.Key)
		if season == nil || episode == nil {
			continue
		}
		latestRevision = row.Revision
		latestSeason, latestEpisode = *season, *episode
		completed = row.Value.Completed || (row.Value.Duration > 0 && row.Value.Position >= row.Value.Duration)
	}
	today := time.Now().UTC().Format("2006-01-02")
	if latestRevision >= 0 && completed && latestSeason > 0 {
		_, _, number, ok := parseMediaID(item.ID)
		if ok {
			n, _ := strconv.Atoi(number)
			season := latestSeason
			query := lookup{Kind: "tv", Feed: "details", ID: n, Season: &season, Page: 1, Language: hc.Language}
			if page, err := fetchMaybeKids(ctx, a.tmdb, query, hc.Kids); err == nil && len(page.Items) > 0 {
				for _, episode := range page.Items[0].Episodes {
					if episode.Season == latestSeason && episode.Number == latestEpisode+1 && (episode.Date == "" || episode.Date <= today) {
						return episode, true
					}
				}
			}
		}
	}
	if item.NextEpisode != nil && item.NextEpisode.Season > 0 && item.NextEpisode.Number > 0 {
		return *item.NextEpisode, true
	}
	return part{}, false
}

func seasonEpisode(key string) (*int, *int) {
	marker := strings.LastIndex(key, ":s")
	if marker < 0 {
		return nil, nil
	}
	rest := key[marker+2:]
	parts := strings.Split(rest, ":e")
	if len(parts) != 2 {
		return nil, nil
	}
	season, err1 := strconv.Atoi(parts[0])
	episode, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || season < 0 || season > 999 || episode <= 0 || episode > 9999 {
		return nil, nil
	}
	return &season, &episode
}

type lookupResult struct {
	Items []media
	More  bool
}

func fetchMaybeKids(ctx context.Context, c *catalogue, q lookup, kids bool) (resultPage, error) {
	if kids {
		return c.fetchKidsPage(ctx, q)
	}
	path, err := q.path()
	if err != nil {
		return resultPage{}, err
	}
	return c.fetch(ctx, path, q)
}

func runLookups(ctx context.Context, c *catalogue, queries []lookup, kids bool) ([]lookupResult, error) {
	if len(queries) == 0 {
		return []lookupResult{}, nil
	}
	results := make([]lookupResult, len(queries))
	errs := make([]error, len(queries))
	done := make([]bool, len(queries))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i, query := range queries {
		wg.Add(1)
		go func(index int, q lookup) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				errs[index] = ctx.Err()
				return
			}
			page, err := fetchMaybeKids(ctx, c, q, kids)
			if err != nil {
				errs[index] = err
				return
			}
			results[index] = lookupResult{Items: page.Items, More: page.More}
			done[index] = true
		}(i, query)
	}
	wg.Wait()
	successes := 0
	var firstErr error
	for i := range results {
		if done[i] {
			successes++
		} else if firstErr == nil && errs[i] != nil {
			firstErr = errs[i]
		}
	}
	if successes == 0 && firstErr != nil {
		return nil, firstErr
	}
	return results, nil
}
