package httpapi

import (
	"context"
	"errors"
	"math"
	"strings"
	"testing"
	"time"
)

func TestRecommendationWeights(t *testing.T) {
	weights, ok := parseRecommendationWeights("0.3,0.2,0.15,0.15,0.1,0.1")
	if !ok || math.Abs(weights.Genre-0.30) > 1e-9 || math.Abs(weights.Explicit-0.10) > 1e-9 {
		t.Fatalf("baseline weights: %#v %v", weights, ok)
	}
	if _, ok := parseRecommendationWeights("1,0,0"); ok {
		t.Fatal("short weight list accepted")
	}
	if _, ok := parseRecommendationWeights("-1,0.2,0.15,0.15,0.1,0.1"); ok {
		t.Fatal("negative weight accepted")
	}
	if _, ok := parseRecommendationWeights("NaN,0.2,0.15,0.15,0.1,0.1"); ok {
		t.Fatal("NaN weight accepted")
	}
	normalized := recommendationWeights{2, 1, 1, 1, 1, 1}.normalized()
	sum := normalized.Genre + normalized.Similarity + normalized.Language + normalized.Quality + normalized.Freshness + normalized.Explicit
	if math.Abs(sum-1) > 1e-9 {
		t.Fatalf("weights not normalized: %v", sum)
	}
}

func TestMediaIdentityAndFeedbackValidation(t *testing.T) {
	parent, kind, number, ok := parseMediaID("tmdb:tv:1396:s1:e2")
	if !ok || parent != "tmdb:tv:1396" || kind != "tv" || number != "1396" {
		t.Fatalf("episode identity: %q %q %q %v", parent, kind, number, ok)
	}
	for _, invalid := range []string{"", "tmdb:movie:0", "tmdb:movie:abc", "tmdb:person:5", "tmdb:movie:2147483648", "tmdb:tv:5:s1", "local:5"} {
		if _, _, _, ok := parseMediaID(invalid); ok {
			t.Fatalf("invalid id accepted: %q", invalid)
		}
	}
	if !parseFeedbackItem("tmdb:movie:42") || parseFeedbackItem("tmdb:movie:42:s1:e1") || parseFeedbackItem("tmdb:movie:0") {
		t.Fatal("feedback item validation")
	}
	for _, valid := range []string{"like", "dislike", "not_interested", "hide"} {
		if !validFeedbackSignal(valid) {
			t.Fatalf("valid signal rejected: %s", valid)
		}
	}
	if validFeedbackSignal("love") {
		t.Fatal("unknown signal accepted")
	}
	if !feedbackExcluded("hide") || !feedbackExcluded("dislike") || feedbackExcluded("like") {
		t.Fatal("feedback exclusion")
	}
}

func TestScoreMissingMetadataAndExplainability(t *testing.T) {
	weights := defaultRecommendationWeights
	taste := buildTaste(profileSignals{Prefs: preferences{Language: "en"}}, []media{{ID: "tmdb:movie:1", Name: "Seed", Language: "en", Genres: []string{"Science Fiction"}, Related: []media{{ID: "tmdb:movie:2", Name: "Related"}}}})
	if taste.Genres["science fiction"] != 1 {
		t.Fatalf("genre affinity not normalized: %#v", taste.Genres)
	}
	missing := media{ID: "tmdb:movie:99", Name: "Mystery"}
	score, reason, _ := scoreRecommendation(missing, taste, weights, map[string]string{})
	if math.IsNaN(score) || math.IsInf(score, 0) || score < 0 || score > 1 {
		t.Fatalf("missing metadata score unsafe: %v", score)
	}
	if reason.Key == "" {
		t.Fatal("missing reason")
	}
	matched := media{ID: "tmdb:movie:3", Name: "Space", Language: "en", Genres: []string{"Science Fiction"}, Rating: floatPtr(8.5), Popularity: 500, Date: "2025-01-01"}
	matchedScore, matchedReason, _ := scoreRecommendation(matched, taste, weights, map[string]string{})
	if matchedScore <= score {
		t.Fatalf("matching title should outrank missing metadata: %v <= %v", matchedScore, score)
	}
	if matchedReason.Key != "genre_interest" && matchedReason.Key != "because_watched" && matchedReason.Key != "preferred_language" && matchedReason.Key != "new_release" && matchedReason.Key != "popular" {
		t.Fatalf("unexpected reason: %#v", matchedReason)
	}
	likedScore, likedReason, _ := scoreRecommendation(matched, taste, weights, map[string]string{"tmdb:movie:3": "like"})
	if likedScore < matchedScore {
		t.Fatalf("explicit like should not reduce score")
	}
	if likedScore > matchedScore && likedReason.Key == "liked" && likedReason.Value != "Space" {
		t.Fatalf("liked explanation value: %#v", likedReason)
	}
}

func TestColdStartRanking(t *testing.T) {
	taste := buildTaste(profileSignals{Prefs: preferences{Language: "en"}}, nil)
	if !taste.ColdStart {
		t.Fatal("empty profile must be cold start")
	}
	popular := media{ID: "tmdb:movie:1", Name: "Popular", Rating: floatPtr(8.2), Popularity: 900, Date: "2024-01-01"}
	obscure := media{ID: "tmdb:movie:2", Name: "Obscure", Rating: floatPtr(4.1), Popularity: 1, Date: "1980-01-01"}
	popularScore, _, _ := scoreRecommendation(popular, taste, defaultRecommendationWeights, map[string]string{})
	obscureScore, _, _ := scoreRecommendation(obscure, taste, defaultRecommendationWeights, map[string]string{})
	if popularScore <= obscureScore {
		t.Fatalf("cold start should rank real popular/quality metadata higher: %v <= %v", popularScore, obscureScore)
	}
	preferred := buildTaste(profileSignals{Prefs: preferences{Language: "en", PreferredGenres: []string{"Comedy"}, PreferredLanguages: []string{"fr"}}}, nil)
	if preferred.ColdStart {
		t.Fatal("optional genre/language selection should personalize")
	}
}

func TestDiversityAndDuplicateRemoval(t *testing.T) {
	candidates := []scoredCandidate{}
	for i := 0; i < 20; i++ {
		candidates = append(candidates, scoredCandidate{Media: media{ID: "tmdb:movie:" + string(rune('a'+i)), Name: "Action", Genres: []string{"Action"}, Language: "en"}, Score: float64(100 - i)})
	}
	for i := 0; i < 12; i++ {
		candidates = append(candidates, scoredCandidate{Media: media{ID: "tmdb:movie:X" + string(rune('a'+i)), Name: "Drama", Genres: []string{"Drama"}, Language: "fr"}, Score: float64(50 - i)})
	}
	selected := diverseSelection(candidates, 20)
	if len(selected) != 20 {
		t.Fatalf("expected 20 selected, got %d", len(selected))
	}
	genres := map[string]int{}
	seen := map[string]bool{}
	for _, item := range selected {
		if seen[item.Media.ID] {
			t.Fatal("duplicate selected")
		}
		seen[item.Media.ID] = true
		genres[primaryGenre(item.Media)]++
	}
	if genres["action"] >= 20 || genres["drama"] < 6 {
		t.Fatalf("diversity cap failed: %#v", genres)
	}
	hc := &homeContext{claims: map[string]string{}, hidden: map[string]bool{}, Signals: profileSignals{Feedback: map[string]string{}}, Taste: tasteProfile{Completed: map[string]bool{"tmdb:movie:2": true}}}
	items := hc.filterItems([]media{{ID: "tmdb:movie:1"}, {ID: "tmdb:movie:1"}, {ID: "tmdb:movie:2"}, {ID: "tmdb:movie:3"}}, false)
	if len(items) != 2 || items[0].ID != "tmdb:movie:1" || items[1].ID != "tmdb:movie:3" {
		t.Fatalf("filter duplicates/completed failed: %#v", items)
	}
	hc.Signals.Feedback["tmdb:movie:1"] = "hide"
	if filtered := hc.filterItems([]media{{ID: "tmdb:movie:1"}, {ID: "tmdb:movie:4"}}, false); len(filtered) != 1 || filtered[0].ID != "tmdb:movie:4" {
		t.Fatalf("dismissed title not removed: %#v", filtered)
	}
	claimed := hc.claimItems("one", []media{{ID: "tmdb:movie:4"}})
	if len(claimed) != 1 {
		t.Fatal("claim failed")
	}
	if other := hc.claimItems("two", []media{{ID: "tmdb:movie:4"}}); len(other) != 0 {
		t.Fatal("duplicate across adjacent shelves")
	}
}

func TestHomeCacheAndDescriptors(t *testing.T) {
	cache := newHomeCache()
	cache.max = 2
	now := time.Now()
	cache.put("a", &homeContext{Key: "a"}, now)
	cache.put("b", &homeContext{Key: "b"}, now.Add(time.Second))
	if cache.get("a", now.Add(2*time.Second)) == nil {
		t.Fatal("cache miss")
	}
	cache.put("c", &homeContext{Key: "c"}, now.Add(3*time.Second))
	if cache.get("b", now.Add(4*time.Second)) == nil || cache.get("c", now.Add(4*time.Second)) == nil {
		t.Fatal("recent cache entries lost")
	}
	if cache.get("a", now.Add(4*time.Second)) != nil {
		t.Fatal("oldest cache entry was not evicted")
	}
	cache.put("expired", &homeContext{Key: "expired"}, now.Add(4*time.Second))
	if cache.get("expired", now.Add(cache.ttl+5*time.Second)) != nil {
		t.Fatal("expired cache entry returned")
	}
	// A revision change uses a new cache key, invalidating prior profile results.
	cache.put("p1|en|en|1|false", &homeContext{Key: "revision-1"}, now.Add(5*time.Second))
	if cache.get("p1|en|en|2|false", now.Add(6*time.Second)) != nil {
		t.Fatal("profile revision did not invalidate cache key")
	}
	hc := &homeContext{Locale: "en", Anchors: []media{{ID: "tmdb:tv:10", Name: "Show"}}, Signals: profileSignals{Feedback: map[string]string{}, Prefs: preferences{Language: "en"}}, Taste: tasteProfile{Genres: map[string]float64{"comedy": 1}, GenreLabels: map[string]string{"comedy": "Comedy"}, TopGenre: "comedy", PrimaryKind: "movie"}}
	hc.Signals.Progress = []progressSignal{{Key: "tmdb:tv:10:s1:e1", Value: progress{Position: 100, Duration: 1000}, Revision: 1}}
	hc.Signals.Watchlist = []statsSignal{{ID: "tmdb:movie:5", Revision: 1}}
	hc.Signals.Favorites = []statsSignal{{ID: "tmdb:movie:6", Revision: 1}}
	descriptors := hc.buildDescriptors()
	ids := map[string]bool{}
	for _, descriptor := range descriptors {
		ids[descriptor.ID] = true
	}
	for _, expected := range []string{"continue-watching", "recommended-for-you", "because-you-watched", "next-episodes", "recent-episodes", "from-watchlist", "favorite-genres", "preferred-language", "trending-today", "popular-week", "new-movies", "coming-soon", "hidden-gems", "rediscover-favorites", "quick-watches", "weekend-cinema"} {
		if !ids[expected] {
			t.Fatalf("missing descriptor %s in %#v", expected, ids)
		}
	}
}

func TestLookupExtendedFiltersAndDiscoveryDefinitions(t *testing.T) {
	min, max := 80, 95
	ratingMin, ratingMax := 6.5, 9.0
	voteMax := 3000
	q := lookup{Kind: "movie", Feed: "filter", Page: 1, Genres: []int{35, 10749}, RuntimeMin: &min, RuntimeMax: &max, RatingMin: &ratingMin, RatingMax: &ratingMax, VoteCountMax: &voteMax, OriginCountry: "KR|JP", Language: "en"}
	path, err := q.path()
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"with_genres=35%2C10749", "with_runtime.gte=80", "with_runtime.lte=95", "vote_average.gte=6.50", "vote_average.lte=9.00", "vote_count.lte=3000", "with_origin_country=KR%7CJP"} {
		if !strings.Contains(path, fragment) {
			t.Fatalf("missing %s in %s", fragment, path)
		}
	}
	bad := []lookup{
		{Kind: "movie", Feed: "filter", Page: 1, Genres: []int{0}},
		{Kind: "movie", Feed: "filter", Page: 1, RuntimeMin: intPtr(100), RuntimeMax: intPtr(90)},
		{Kind: "movie", Feed: "filter", Page: 1, RatingMin: floatPtr(9), RatingMax: floatPtr(5)},
		{Kind: "movie", Feed: "filter", Page: 1, OriginCountry: "kr"},
		{Kind: "movie", Feed: "recent", Page: 1, Region: "usa"},
	}
	for _, query := range bad {
		if _, err := query.path(); err == nil {
			t.Fatalf("unsafe/invalid query accepted: %#v", query)
		}
	}
	collections, moods := discoveryDefinitions()
	if len(collections) < 10 || len(moods) < 14 {
		t.Fatalf("expected full definition sets, got %d collections, %d moods", len(collections), len(moods))
	}
	check := func(kind string, query discoveryQuery) {
		lookup := lookup{Kind: query.Kind, Feed: query.Feed, Page: 1, Genre: query.Genre, Genres: query.Genres, OriginalLanguage: query.OriginalLanguage, Year: query.Year, From: query.From, To: query.To, RuntimeMin: query.RuntimeMin, RuntimeMax: query.RuntimeMax, RatingMin: query.RatingMin, RatingMax: query.RatingMax, VoteMin: query.VoteMin, VoteCountMax: query.VoteCountMax, Sort: query.Sort, Status: query.Status, OriginCountry: query.OriginCountry}
		if _, err := lookup.path(); err != nil {
			t.Fatalf("%s definition invalid: %s %v", kind, query.Kind, err)
		}
	}
	for _, def := range append(collections, moods...) {
		check(def.ID, def.Query)
		for _, extra := range def.ExtraQueries {
			check(def.ID, extra)
		}
	}
}

func TestNormalizedMetadataCarriesListGenresAndEpisodes(t *testing.T) {
	next := part{ID: 9, Name: "Next", Season: 2, Number: 3, Date: "2027-01-02", Still: "/still.jpg", Rating: 8.1}
	raw := rawTitle{ID: 7, Name: "Show", Language: "ja", GenreIDs: []int{16, 878}, Popularity: 120, Votes: 250, Rating: 8.2, NextEpisode: &next}
	m, ok := normalize(raw, "tv", false, "")
	if !ok || !m.Anime || len(m.Genres) != 2 || m.Popularity != 120 || m.Votes != 250 || m.NextEpisode == nil || m.NextEpisode.Number != 3 {
		t.Fatalf("normalized metadata incomplete: %#v", m)
	}
}

func TestKidsHomeDescriptorsStayWithinAllowedShelves(t *testing.T) {
	hc := &homeContext{Locale: "en", Kids: true, Signals: profileSignals{Feedback: map[string]string{}, Prefs: preferences{Language: "en"}}, Taste: tasteProfile{Genres: map[string]float64{"comedy": 1}, GenreLabels: map[string]string{"comedy": "Comedy"}, TopGenre: "comedy", PrimaryKind: "movie"}}
	hc.Signals.Progress = []progressSignal{{Key: "tmdb:movie:1", Value: progress{Position: 100, Duration: 1000}, Revision: 1}}
	hc.Signals.Watchlist = []statsSignal{{ID: "tmdb:movie:2", Revision: 1}}
	hc.Signals.Favorites = []statsSignal{{ID: "tmdb:movie:3", Revision: 1}}
	hc.Signals.Prefs.PreferredLanguages = []string{"en"}
	allowed := map[string]bool{"continue-watching": true, "recommended-for-you": true, "next-episodes": true, "recent-episodes": true, "favorite-genres": true, "anime-picks": true, "trending-today": true, "new-movies": true, "family-night": true, "quick-watches": true}
	for _, descriptor := range hc.buildDescriptors() {
		if !allowed[descriptor.ID] {
			t.Fatalf("Kids home exposed unsupported shelf %s", descriptor.ID)
		}
	}
}

func TestNightHelpers(t *testing.T) {
	if !nightRuntimeFits(0, 0) || !nightRuntimeFits(95, 120) || nightRuntimeFits(120, 120) == false || nightRuntimeFits(121, 120) || nightRuntimeFits(0, 120) {
		t.Fatal("strict runtime matching")
	}
	if !nightContextValid("") || !nightContextValid("alone") || !nightContextValid("together") || !nightContextValid("family") || nightContextValid("party") {
		t.Fatal("night context validation")
	}
	if _, ok := moodDefinition("feel-good"); !ok {
		t.Fatal("valid mood missing")
	}
	if _, ok := moodDefinition("not-a-mood"); ok {
		t.Fatal("invalid mood accepted")
	}
	criteria := nightsCriteria{Mood: "feel-good", MoodTitle: "Feel Good", Genre: 35, OriginalLanguage: "en", MaxRuntime: 120, Context: "family"}
	media := struct {
		Runtime int
	}{Runtime: 96}
	reason := nightReasonFor(mediaFromRuntime(media.Runtime), recommendationReason{Key: "popular"}, criteria, criteria.MoodTitle, "Comedy")
	if reason.Key != "night_mood" || reason.Value != "Feel Good" {
		t.Fatalf("mood explanation: %#v", reason)
	}
	criteria.Mood = ""
	criteria.MoodTitle = ""
	reason = nightReasonFor(mediaFromRuntime(media.Runtime), recommendationReason{Key: "popular"}, criteria, "", "Comedy")
	if reason.Key != "genre_interest" || reason.Value != "Comedy" {
		t.Fatalf("genre explanation: %#v", reason)
	}
	criteria.Genre = 0
	reason = nightReasonFor(mediaFromRuntime(media.Runtime), recommendationReason{Key: "popular"}, criteria, "", "")
	if reason.Key != "night_language" || reason.Value != "EN" {
		t.Fatalf("language explanation: %#v", reason)
	}
	criteria.OriginalLanguage = ""
	reason = nightReasonFor(mediaFromRuntime(media.Runtime), recommendationReason{Key: "popular"}, criteria, "", "")
	if reason.Key != "night_family" {
		t.Fatalf("family explanation: %#v", reason)
	}
	criteria.Context = "alone"
	reason = nightReasonFor(mediaFromRuntime(media.Runtime), recommendationReason{Key: "popular"}, criteria, "", "")
	if reason.Key != "night_time" || reason.Value != "96" {
		t.Fatalf("time explanation: %#v", reason)
	}
}

func mediaFromRuntime(runtime int) media {
	return media{ID: "tmdb:movie:1", Name: "Fixture", Runtime: runtime}
}

func TestNightProviderErrorsAndTVGenres(t *testing.T) {
	if tvGenreSupported(27) || tvGenreSupported(28) || !tvGenreSupported(18) || !tvGenreSupported(35) || !tvGenreSupported(80) {
		t.Fatal("TMDB TV genre support map is inaccurate")
	}
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{context.DeadlineExceeded, 504, "metadata_timeout"},
		{unavailable, 502, "provider_unavailable"},
		{context.Canceled, 503, "unavailable"},
		{errors.New("transport reset"), 502, "provider_unavailable"},
	} {
		var got failure
		if !errors.As(nightProviderError(tc.err), &got) || got.status != tc.status || got.code != tc.code {
			t.Fatalf("provider error %v mapped to %#v, want %d %s", tc.err, got, tc.status, tc.code)
		}
	}
}
