package httpapi

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// recommendationWeights is the explainable baseline scoring model. The
// environment variable RECOMMENDATION_WEIGHTS may override the six values in
// order: genre, similarity, language, quality, freshness, explicit.
type recommendationWeights struct {
	Genre      float64
	Similarity float64
	Language   float64
	Quality    float64
	Freshness  float64
	Explicit   float64
}

var defaultRecommendationWeights = recommendationWeights{
	Genre: 0.30, Similarity: 0.20, Language: 0.15, Quality: 0.15, Freshness: 0.10, Explicit: 0.10,
}

func parseRecommendationWeights(raw string) (recommendationWeights, bool) {
	parts := strings.Split(strings.TrimSpace(raw), ",")
	if len(parts) != 6 {
		return defaultRecommendationWeights, false
	}
	values := make([]float64, 6)
	total := 0.0
	for i, part := range parts {
		value, err := strconv.ParseFloat(strings.TrimSpace(part), 64)
		if err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1 {
			return defaultRecommendationWeights, false
		}
		values[i] = value
		total += value
	}
	if total <= 0 {
		return defaultRecommendationWeights, false
	}
	return recommendationWeights{values[0], values[1], values[2], values[3], values[4], values[5]}, true
}

func (w recommendationWeights) normalized() recommendationWeights {
	total := w.Genre + w.Similarity + w.Language + w.Quality + w.Freshness + w.Explicit
	if total <= 0 || math.IsNaN(total) || math.IsInf(total, 0) {
		return defaultRecommendationWeights
	}
	return recommendationWeights{w.Genre / total, w.Similarity / total, w.Language / total, w.Quality / total, w.Freshness / total, w.Explicit / total}
}

type recommendationReason struct {
	Key   string `json:"key"`
	Value string `json:"value,omitempty"`
}

type tasteRecent struct {
	ID       string
	Name     string
	Weight   float64
	Related  map[string]bool
	Genres   []string
	Language string
}

type tasteProfile struct {
	Genres             map[string]float64
	GenreLabels        map[string]string
	Languages          map[string]float64
	Kinds              map[string]float64
	Liked              map[string]bool
	Completed          map[string]bool
	Dismissed          map[string]bool
	Disliked           map[string]bool
	PreferredGenres    []string
	PreferredLanguages []string
	Recent             []tasteRecent
	Rewatch            bool
	ColdStart          bool
	Anchor             string
	PrimaryKind        string
	TopGenre           string
}

type scoredCandidate struct {
	Media   media
	Score   float64
	Reason  recommendationReason
	Related string
}

var tmdbMediaPattern = regexp.MustCompile(`^tmdb:(movie|tv):([1-9][0-9]{0,9})(?::s[0-9]{1,3}:e[0-9]{1,4})?$`)

func parseMediaID(raw string) (parent, kind, number string, ok bool) {
	match := tmdbMediaPattern.FindStringSubmatch(raw)
	if len(match) != 3 {
		return "", "", "", false
	}
	value, err := strconv.ParseUint(match[2], 10, 32)
	if err != nil || value == 0 || value > 2147483647 {
		return "", "", "", false
	}
	return "tmdb:" + match[1] + ":" + match[2], match[1], match[2], true
}

func feedbackExcluded(signal string) bool {
	return signal == "not_interested" || signal == "hide" || signal == "dislike"
}

func normalizeMap(values map[string]float64) map[string]float64 {
	max := 0.0
	for _, value := range values {
		if value > max {
			max = value
		}
	}
	if max <= 0 {
		return map[string]float64{}
	}
	normalized := make(map[string]float64, len(values))
	for key, value := range values {
		normalized[key] = math.Max(0, math.Min(1, value/max))
	}
	return normalized
}

func buildTaste(signals profileSignals, anchors []media) tasteProfile {
	taste := tasteProfile{
		Genres: map[string]float64{}, GenreLabels: map[string]string{}, Languages: map[string]float64{},
		Kinds: map[string]float64{}, Liked: map[string]bool{}, Completed: map[string]bool{},
		Dismissed: map[string]bool{}, Disliked: map[string]bool{},
		PreferredGenres:    append([]string(nil), signals.Prefs.PreferredGenres...),
		PreferredLanguages: append([]string(nil), signals.Prefs.PreferredLanguages...),
		Rewatch:            signals.Prefs.Rewatch,
	}
	rawGenres, rawLanguages, rawKinds := map[string]float64{}, map[string]float64{}, map[string]float64{}
	for item, signal := range signals.Feedback {
		if !parseFeedbackItem(item) {
			continue
		}
		switch signal {
		case "like":
			taste.Liked[item] = true
		case "dislike":
			taste.Disliked[item] = true
		case "not_interested", "hide":
			taste.Dismissed[item] = true
		}
	}
	for _, row := range signals.Progress {
		parent, kind, _, ok := parseMediaID(row.Key)
		if !ok {
			continue
		}
		p := row.Value
		if p.Duration <= 0 || p.Position < 0 || p.Position > p.Duration {
			continue
		}
		completed := p.Completed || p.Position >= p.Duration
		meaningful := completed || p.Position >= 30 || float64(p.Position)/float64(p.Duration) >= 0.08
		if !meaningful {
			continue
		}
		if completed {
			taste.Completed[parent] = true
		}
		rawKinds[kind] += 1
		if len(taste.Recent) >= 3 {
			continue
		}
		duplicate := false
		for _, recent := range taste.Recent {
			if recent.ID == parent {
				duplicate = true
				break
			}
		}
		if !duplicate {
			taste.Recent = append(taste.Recent, tasteRecent{ID: parent, Name: parent, Weight: 1})
		}
	}
	for _, anchor := range anchors {
		parent, kind, _, ok := parseMediaID(anchor.ID)
		if !ok {
			continue
		}
		for _, genre := range anchor.Genres {
			label := strings.TrimSpace(genre)
			key := strings.ToLower(label)
			if key == "" {
				continue
			}
			rawGenres[key] += 1
			taste.GenreLabels[key] = label
		}
		if anchor.Language != "" {
			rawLanguages[strings.ToLower(anchor.Language)] += 1
		}
		rawKinds[kind] += 1.2
		for i := range taste.Recent {
			if taste.Recent[i].ID == parent {
				taste.Recent[i].Name = anchor.Name
				taste.Recent[i].Genres = append([]string(nil), anchor.Genres...)
				taste.Recent[i].Language = anchor.Language
				taste.Recent[i].Related = map[string]bool{}
				for _, related := range anchor.Related {
					taste.Recent[i].Related[related.ID] = true
				}
				// Recent anchors are more valuable than watchlist/favorite anchors.
				taste.Recent[i].Weight = 1.2
				break
			}
		}
		if taste.Anchor == "" && anchor.Name != "" {
			for _, row := range signals.Progress {
				if strings.HasPrefix(row.Key, parent) {
					taste.Anchor = anchor.Name
					break
				}
			}
			if taste.Anchor == "" {
				taste.Anchor = anchor.Name
			}
		}
	}
	for _, genre := range signals.Prefs.PreferredGenres {
		key := strings.ToLower(strings.TrimSpace(genre))
		if key != "" {
			rawGenres[key] += 1.5
			if taste.GenreLabels[key] == "" {
				taste.GenreLabels[key] = strings.TrimSpace(genre)
			}
		}
	}
	for _, language := range signals.Prefs.PreferredLanguages {
		rawLanguages[strings.ToLower(language)] += 1.5
	}
	for _, saved := range append(append([]statsSignal(nil), signals.Watchlist...), signals.Favorites...) {
		parent, kind, _, ok := parseMediaID(saved.ID)
		if !ok {
			continue
		}
		rawKinds[kind] += 0.2
		_ = parent
	}
	taste.Genres = normalizeMap(rawGenres)
	taste.Languages = normalizeMap(rawLanguages)
	taste.Kinds = normalizeMap(rawKinds)
	taste.TopGenre = ""
	top := 0.0
	for key, value := range taste.Genres {
		if value > top || value == top && key < taste.TopGenre {
			top = value
			taste.TopGenre = key
		}
	}
	taste.PrimaryKind = "movie"
	if taste.Kinds["tv"] > taste.Kinds["movie"] {
		taste.PrimaryKind = "tv"
	}
	taste.ColdStart = len(taste.Recent) == 0 && len(signals.Watchlist) == 0 && len(signals.Favorites) == 0 && len(taste.Liked) == 0 && len(taste.Completed) == 0 && len(taste.PreferredGenres) == 0 && len(taste.PreferredLanguages) == 0
	return taste
}

func settleAnchors(taste *tasteProfile, anchors []media) {
	nameByID := map[string]media{}
	for _, anchor := range anchors {
		nameByID[anchor.ID] = anchor
	}
	for i := range taste.Recent {
		if anchor, ok := nameByID[taste.Recent[i].ID]; ok {
			taste.Recent[i].Name = anchor.Name
			taste.Recent[i].Genres = append([]string(nil), anchor.Genres...)
			taste.Recent[i].Language = anchor.Language
			taste.Recent[i].Related = map[string]bool{}
			for _, related := range anchor.Related {
				taste.Recent[i].Related[related.ID] = true
			}
		}
		if taste.Recent[i].Name == "" {
			taste.Recent[i].Name = taste.Recent[i].ID
		}
	}
	if taste.Anchor == "" && len(taste.Recent) > 0 {
		taste.Anchor = taste.Recent[0].Name
	}
}

func genreAffinity(media media, taste tasteProfile) (float64, string) {
	if len(media.Genres) == 0 {
		return 0, ""
	}
	total, best := 0.0, 0.0
	bestLabel := ""
	for _, genre := range media.Genres {
		key := strings.ToLower(genre)
		value := taste.Genres[key]
		if value > best {
			best = value
			bestLabel = genre
			if taste.GenreLabels[key] != "" {
				bestLabel = taste.GenreLabels[key]
			}
		}
		total += value
	}
	score := (total/float64(len(media.Genres)))*0.6 + best*0.4
	if media.Anime {
		if anime := taste.Genres["animation"]; anime > 0 {
			score = math.Max(score, anime*0.9)
			if bestLabel == "" {
				bestLabel = taste.GenreLabels["animation"]
			}
		}
	}
	return clamp01(score), bestLabel
}

func overlapGenres(a, b []string) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	set := make(map[string]bool, len(a))
	for _, genre := range a {
		set[strings.ToLower(genre)] = true
	}
	count := 0
	for _, genre := range b {
		if set[strings.ToLower(genre)] {
			count++
		}
	}
	return clamp01(float64(count) / float64(len(a)))
}

func similarityAffinity(media media, taste tasteProfile) (float64, string, string) {
	if len(taste.Recent) == 0 {
		return 0, "", ""
	}
	totalWeight, score, anchorID, anchorName := 0.0, 0.0, "", ""
	for _, recent := range taste.Recent[:min(3, len(taste.Recent))] {
		weight := math.Max(0.1, recent.Weight)
		totalWeight += weight
		value := 0.0
		if recent.Related[media.ID] {
			value += 1
			if anchorID == "" {
				anchorID, anchorName = recent.ID, recent.Name
			}
		}
		value += overlapGenres(recent.Genres, media.Genres) * 0.5
		if recent.Language != "" && strings.EqualFold(recent.Language, media.Language) {
			value += 0.1
		}
		score += weight * clamp01(value)
	}
	if totalWeight <= 0 {
		return 0, "", ""
	}
	return clamp01(score / totalWeight), anchorID, anchorName
}

func languageAffinity(media media, taste tasteProfile) float64 {
	if media.Language == "" {
		return 0.25
	}
	return clamp01(taste.Languages[strings.ToLower(media.Language)])
}

func qualityScore(media media) float64 {
	rating := 0.35
	if media.Rating != nil && *media.Rating >= 0 && *media.Rating <= 10 {
		rating = *media.Rating / 10
	}
	popularity := 0.3
	if media.Popularity > 0 {
		popularity = clamp01(math.Log10(media.Popularity+1) / 3)
	}
	return clamp01(rating*0.65 + popularity*0.35)
}

func freshnessScore(media media) float64 {
	year := 0
	if len(media.Date) >= 4 {
		year, _ = strconv.Atoi(media.Date[:4])
	}
	if year < 1870 {
		return 0.3
	}
	age := time.Now().Year() - year
	switch {
	case age <= 1:
		return 1
	case age <= 3:
		return 0.8
	case age <= 8:
		return 0.55
	default:
		return 0.25
	}
}

func explicitScore(signal string) float64 {
	switch signal {
	case "like":
		return 1
	case "dislike":
		return 0
	default:
		return 0.5
	}
}

func scoreRecommendation(media media, taste tasteProfile, weights recommendationWeights, feedback map[string]string) (float64, recommendationReason, string) {
	weight := weights.normalized()
	genre, genreLabel := genreAffinity(media, taste)
	similar, anchorID, anchorName := similarityAffinity(media, taste)
	language := languageAffinity(media, taste)
	quality := qualityScore(media)
	fresh := freshnessScore(media)
	parent, _, _, _ := parseMediaID(media.ID)
	explicit := explicitScore(feedback[parent])
	score := genre*weight.Genre + similar*weight.Similarity + language*weight.Language + quality*weight.Quality + fresh*weight.Freshness + explicit*weight.Explicit
	if feedback[parent] == "like" && parent != "" {
		explicit = 1
	}
	parts := []struct {
		value  float64
		reason recommendationReason
	}{
		{similar * weight.Similarity, recommendationReason{Key: "because_watched", Value: anchorName}},
		{genre * weight.Genre, recommendationReason{Key: "genre_interest", Value: genreLabel}},
		{language * weight.Language, recommendationReason{Key: "preferred_language"}},
		{explicit * weight.Explicit, recommendationReason{Key: "liked"}},
		{fresh * weight.Freshness, recommendationReason{Key: "new_release"}},
		{quality * weight.Quality, recommendationReason{Key: "popular"}},
	}
	sort.SliceStable(parts, func(i, j int) bool { return parts[i].value > parts[j].value })
	reason := recommendationReason{Key: "recommended"}
	for _, part := range parts {
		if part.value <= 0 {
			continue
		}
		if part.reason.Key == "because_watched" && part.reason.Value == "" {
			continue
		}
		if part.reason.Key == "genre_interest" && part.reason.Value == "" {
			continue
		}
		reason = part.reason
		break
	}
	if reason.Key == "liked" && parent != "" {
		reason.Value = media.Name
	}
	return clamp01(score), reason, anchorID
}

func clamp01(value float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	return math.Max(0, math.Min(1, value))
}

func primaryGenre(media media) string {
	if media.Anime {
		return "anime"
	}
	if len(media.Genres) > 0 {
		return strings.ToLower(media.Genres[0])
	}
	return "unknown"
}

func diverseSelection(items []scoredCandidate, limit int) []scoredCandidate {
	if limit <= 0 || len(items) <= 1 {
		return items
	}
	selected := make([]scoredCandidate, 0, min(limit, len(items)))
	used := map[string]bool{}
	genreCount := map[string]int{}
	languageCount := map[string]int{}
	genreCap := max(2, limit/3)
	languageCap := max(3, limit/2)
	for pass, multiplier := range []int{1, 2, limit} {
		passGenreCap := genreCap * multiplier
		passLanguageCap := languageCap * multiplier
		if pass == 2 {
			passGenreCap, passLanguageCap = limit, limit
		}
		for _, item := range items {
			if len(selected) >= limit {
				break
			}
			if used[item.Media.ID] {
				continue
			}
			genre := primaryGenre(item.Media)
			language := strings.ToLower(item.Media.Language)
			if genreCount[genre] >= passGenreCap || languageCount[language] >= passLanguageCap {
				continue
			}
			used[item.Media.ID] = true
			genreCount[genre]++
			languageCount[language]++
			selected = append(selected, item)
		}
		if len(selected) >= limit {
			break
		}
	}
	sort.SliceStable(selected, func(i, j int) bool { return selected[i].Score > selected[j].Score })
	return selected
}

func knownGenreID(name string) (int, bool) {
	key := strings.ToLower(strings.TrimSpace(name))
	for id, label := range tmdbGenreNames {
		if strings.ToLower(label) == key {
			return id, true
		}
	}
	return 0, false
}
