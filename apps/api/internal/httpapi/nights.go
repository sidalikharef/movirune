package httpapi

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type nightsRequest struct {
	Mood             string   `json:"mood"`
	Genre            int      `json:"genre"`
	OriginalLanguage string   `json:"originalLanguage"`
	MaxRuntime       int      `json:"maxRuntime"`
	Context          string   `json:"context"`
	Exclude          []string `json:"exclude"`
	Limit            int      `json:"limit"`
	AllowRelaxTime   bool     `json:"allowRelaxTime"`
}

type nightsCriteria struct {
	Mood             string `json:"mood,omitempty"`
	MoodTitle        string `json:"moodTitle,omitempty"`
	Genre            int    `json:"genre,omitempty"`
	GenreLabel       string `json:"genreLabel,omitempty"`
	OriginalLanguage string `json:"originalLanguage,omitempty"`
	MaxRuntime       int    `json:"maxRuntime,omitempty"`
	Context          string `json:"context"`
	Limit            int    `json:"limit"`
}

type nightsResponse struct {
	Suggestions     []media                         `json:"suggestions"`
	Reasons         map[string]recommendationReason `json:"reasons,omitempty"`
	Criteria        nightsCriteria                  `json:"criteria"`
	Relaxed         bool                            `json:"relaxed"`
	RelaxedReason   string                          `json:"relaxedReason,omitempty"`
	ProfileRevision int64                           `json:"profileRevision"`
	Locale          string                          `json:"locale"`
	GeneratedAt     time.Time                       `json:"generatedAt"`
}

func nightContextValid(value string) bool {
	return value == "" || value == "alone" || value == "together" || value == "family"
}

func nightRuntimeFits(runtime, maxRuntime int) bool {
	if maxRuntime <= 0 {
		return true
	}
	return runtime > 0 && runtime <= maxRuntime
}

func moodDefinition(id string) (discoveryDefinition, bool) {
	_, moods := discoveryDefinitions()
	for _, mood := range moods {
		if mood.ID == id {
			return mood, true
		}
	}
	return discoveryDefinition{}, false
}

func lookupFromDiscovery(query discoveryQuery, language string) lookup {
	return lookup{
		Kind: query.Kind, Feed: query.Feed, Page: 1, Language: language,
		Genre: query.Genre, Genres: query.Genres, OriginalLanguage: query.OriginalLanguage,
		Year: query.Year, From: query.From, To: query.To,
		RuntimeMin: query.RuntimeMin, RuntimeMax: query.RuntimeMax,
		RatingMin: query.RatingMin, RatingMax: query.RatingMax,
		VoteMin: query.VoteMin, VoteCountMax: query.VoteCountMax,
		Sort: query.Sort, Status: query.Status, OriginCountry: query.OriginCountry,
	}
}

func nightReasonFor(media media, base recommendationReason, criteria nightsCriteria, moodTitle, genreLabel string) recommendationReason {
	switch {
	case moodTitle != "":
		return recommendationReason{Key: "night_mood", Value: moodTitle}
	case criteria.Genre != 0 && genreLabel != "":
		return recommendationReason{Key: "genre_interest", Value: genreLabel}
	case criteria.OriginalLanguage != "":
		return recommendationReason{Key: "night_language", Value: strings.ToUpper(criteria.OriginalLanguage)}
	case criteria.Context == "family":
		return recommendationReason{Key: "night_family"}
	case criteria.MaxRuntime > 0 && media.Runtime > 0:
		return recommendationReason{Key: "night_time", Value: strconv.Itoa(media.Runtime)}
	}
	if base.Key == "" {
		return recommendationReason{Key: "recommended"}
	}
	return base
}

func (a *api) nights(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	var body nightsRequest
	if decode(r, &body) != nil {
		return nil, bad
	}
	if !nightContextValid(body.Context) {
		return nil, bad
	}
	if body.Context == "" {
		body.Context = "alone"
	}
	if body.Limit == 0 {
		body.Limit = 5
	}
	if body.Limit < 1 || body.Limit > 8 {
		return nil, bad
	}
	if body.MaxRuntime != 0 && (body.MaxRuntime < 30 || body.MaxRuntime > 600) {
		return nil, bad
	}
	if body.Genre < 0 || body.Genre > 99999 {
		return nil, bad
	}
	if body.OriginalLanguage != "" && !lang.MatchString(body.OriginalLanguage) {
		return nil, bad
	}
	if len(body.Exclude) > 20 {
		return nil, bad
	}
	exclude := map[string]bool{}
	for _, raw := range body.Exclude {
		parent, _, _, ok := parseMediaID(raw)
		if !ok {
			return nil, bad
		}
		exclude[parent] = true
	}
	var mood *discoveryDefinition
	if body.Mood != "" {
		found, ok := moodDefinition(body.Mood)
		if !ok {
			return nil, bad
		}
		mood = &found
	}
	signals, err := a.loadProfileSignals(ctx, u, r.PathValue("profile"))
	if err != nil {
		return nil, err
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("nights:"+u.Account, 120) || !a.allow("tmdb", 600) {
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
	criteria := nightsCriteria{
		Mood: body.Mood, Genre: body.Genre, OriginalLanguage: body.OriginalLanguage,
		MaxRuntime: body.MaxRuntime, Context: body.Context, Limit: body.Limit,
	}
	if body.Genre != 0 {
		criteria.GenreLabel = tmdbGenreNames[body.Genre]
	}
	family := signals.Kids || body.Context == "family"
	moodTitle := ""
	if mood != nil {
		moodTitle = localizeText(locale, mood.TitleKey, mood.Title)
		criteria.MoodTitle = moodTitle
	}
	effectiveRuntime := body.MaxRuntime
	suggestions, reasons, err := a.suggestNights(ctx, hc, criteria, mood, exclude, family, effectiveRuntime)
	if err != nil {
		return nil, err
	}
	relaxed := false
	relaxedReason := ""
	if len(suggestions) == 0 && body.MaxRuntime > 0 && body.Context != "family" && body.AllowRelaxTime {
		relaxedCriteria := criteria
		relaxedCriteria.MaxRuntime = 0
		suggestions, reasons, err = a.suggestNights(ctx, hc, relaxedCriteria, mood, exclude, family, 0)
		if err != nil {
			return nil, err
		}
		if len(suggestions) > 0 {
			relaxed = true
			relaxedReason = "time"
			criteria = relaxedCriteria
		}
	}
	if suggestions == nil {
		suggestions = []media{}
	}
	return nightsResponse{
		Suggestions: suggestions, Reasons: reasons, Criteria: criteria,
		Relaxed: relaxed, RelaxedReason: relaxedReason,
		ProfileRevision: hc.Revision, Locale: locale, GeneratedAt: time.Now().UTC(),
	}, nil
}

func tvGenreSupported(id int) bool {
	switch id {
	case 16, 18, 35, 37, 80, 99, 10751, 10759, 10762, 10763, 10764, 10765, 10766, 10767, 10768, 10770:
		return true
	default:
		return false
	}
}

// Keep upstream timeouts distinguishable from other provider failures so the
// desktop can explain whether to retry, wait, or change criteria.
func nightProviderError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return failure{504, "metadata_timeout"}
	}
	var upstream failure
	if errors.As(err, &upstream) {
		return upstream
	}
	if errors.Is(err, context.Canceled) {
		return failure{503, "unavailable"}
	}
	return unavailable
}

func (a *api) suggestNights(ctx context.Context, hc *homeContext, criteria nightsCriteria, mood *discoveryDefinition, exclude map[string]bool, family bool, maxRuntime int) ([]media, map[string]recommendationReason, error) {
	language := hc.Language
	queries := []lookup{}
	if mood != nil {
		query := lookupFromDiscovery(mood.Query, language)
		if criteria.OriginalLanguage != "" {
			query.OriginalLanguage = criteria.OriginalLanguage
		}
		if maxRuntime > 0 {
			query.Kind = "movie"
			query.Feed = "filter"
			query.RuntimeMax = intPtr(maxRuntime)
			if query.RuntimeMin != nil && *query.RuntimeMin > maxRuntime {
				return []media{}, map[string]recommendationReason{}, nil
			}
		}
		queries = append(queries, query)
	} else if criteria.Genre != 0 || criteria.OriginalLanguage != "" {
		// Combine genre and language in one upstream query instead of
		// over-fetching unrelated pools. Movies remain the runtime-safe kind.
		query := lookup{
			Kind: "movie", Feed: "filter", Genre: criteria.Genre,
			OriginalLanguage: criteria.OriginalLanguage, Sort: "popularity.desc",
			Page: 1, Language: language, VoteMin: intPtr(20),
		}
		if maxRuntime > 0 {
			query.RuntimeMax = intPtr(maxRuntime)
			queries = append(queries, query)
		} else {
			queries = append(queries, query)
			// TMDB TV genre IDs differ; skip unsupported TV genre filters.
			if criteria.Genre == 0 || tvGenreSupported(criteria.Genre) {
				tvQuery := query
				tvQuery.Kind = "tv"
				queries = append(queries, tvQuery)
			}
		}
	} else {
		query := lookup{Kind: "movie", Feed: "filter", Sort: "popularity.desc", Page: 1, Language: language, VoteMin: intPtr(50)}
		if family {
			query.Genre = 10751
		}
		if maxRuntime > 0 {
			query.RuntimeMax = intPtr(maxRuntime)
			queries = append(queries, query)
		} else {
			queries = append(queries, query)
			tvQuery := query
			tvQuery.Kind = "tv"
			tvQuery.VoteMin = intPtr(30)
			queries = append(queries, tvQuery)
		}
	}
	if len(queries) > 5 {
		queries = queries[:5]
	}
	results, queryErr := runLookups(ctx, a.tmdb, queries, family)
	if queryErr != nil && len(results) == 0 {
		return nil, nil, nightProviderError(queryErr)
	}
	seen := map[string]bool{}
	pool := []media{}
	addPool := func(items []media) {
		for _, item := range items {
			parent, _, _, ok := parseMediaID(item.ID)
			if !ok || seen[parent] {
				continue
			}
			seen[parent] = true
			pool = append(pool, item)
		}
	}
	for _, result := range results {
		addPool(result.Items)
	}
	if !family && mood == nil {
		candidateMedia := make([]media, 0, len(hc.Candidates))
		for _, candidate := range hc.Candidates {
			candidateMedia = append(candidateMedia, candidate.Media)
		}
		addPool(candidateMedia)
	}
	filtered := hc.filterItems(pool, false)
	allowed := []media{}
	genreLabel := ""
	if criteria.Genre != 0 {
		genreLabel = strings.ToLower(tmdbGenreNames[criteria.Genre])
	}
	for _, item := range filtered {
		parent, kind, _, ok := parseMediaID(item.ID)
		if !ok || exclude[parent] {
			continue
		}
		if maxRuntime > 0 && kind != "movie" {
			continue
		}
		if genreLabel != "" {
			matches := false
			for _, genre := range item.Genres {
				if strings.EqualFold(genre, genreLabel) {
					matches = true
					break
				}
			}
			if !matches {
				continue
			}
		}
		if criteria.OriginalLanguage != "" && !strings.EqualFold(item.Language, criteria.OriginalLanguage) {
			continue
		}
		allowed = append(allowed, item)
	}
	scored := make([]scoredCandidate, 0, len(allowed))
	for _, item := range allowed {
		score, reason, _ := scoreRecommendation(item, hc.Taste, hc.Weights, hc.Signals.Feedback)
		scored = append(scored, scoredCandidate{Media: item, Score: score, Reason: reason})
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].Score != scored[j].Score {
			return scored[i].Score > scored[j].Score
		}
		return scored[i].Media.ID < scored[j].Media.ID
	})
	shortlist := diverseSelection(scored, min(16, max(criteria.Limit*2, 8)))
	if len(shortlist) == 0 {
		return []media{}, map[string]recommendationReason{}, nil
	}
	detailQueries := make([]lookup, 0, len(shortlist))
	for _, candidate := range shortlist {
		_, kind, number, ok := parseMediaID(candidate.Media.ID)
		if !ok {
			continue
		}
		n, _ := strconv.Atoi(number)
		detailQueries = append(detailQueries, lookup{Kind: kind, Feed: "details", ID: n, Page: 1, Language: language})
	}
	details, detailErr := runLookups(ctx, a.tmdb, detailQueries, family)
	if detailErr != nil && len(details) == 0 {
		return nil, nil, nightProviderError(detailErr)
	}
	finalCandidates := []scoredCandidate{}
	for i, detail := range details {
		if i >= len(shortlist) || len(detail.Items) == 0 {
			continue
		}
		item := detail.Items[0]
		if item.ID != shortlist[i].Media.ID {
			continue
		}
		if maxRuntime > 0 && !nightRuntimeFits(item.Runtime, maxRuntime) {
			continue
		}
		score, baseReason, _ := scoreRecommendation(item, hc.Taste, hc.Weights, hc.Signals.Feedback)
		reason := nightReasonFor(item, baseReason, criteria, criteria.MoodTitle, genreLabelTitle(criteria.Genre))
		finalCandidates = append(finalCandidates, scoredCandidate{Media: item, Score: score, Reason: reason})
	}
	sort.SliceStable(finalCandidates, func(i, j int) bool {
		if finalCandidates[i].Score != finalCandidates[j].Score {
			return finalCandidates[i].Score > finalCandidates[j].Score
		}
		return finalCandidates[i].Media.ID < finalCandidates[j].Media.ID
	})
	selected := diverseSelection(finalCandidates, criteria.Limit)
	if len(selected) > criteria.Limit {
		selected = selected[:criteria.Limit]
	}
	suggestions := make([]media, 0, len(selected))
	reasons := map[string]recommendationReason{}
	for _, candidate := range selected {
		suggestions = append(suggestions, candidate.Media)
		reasons[candidate.Media.ID] = candidate.Reason
	}
	return suggestions, reasons, nil
}

func genreLabelTitle(id int) string {
	if id == 0 {
		return ""
	}
	return tmdbGenreNames[id]
}
