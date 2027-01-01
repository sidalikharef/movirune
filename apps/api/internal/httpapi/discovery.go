package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type catalogue struct {
	token  string
	client *http.Client
	mu     sync.Mutex
	cache  map[string]cachedPage
	certMu sync.Mutex
	certs  map[string]certEntry
}
type certEntry struct {
	allowed bool
	expires time.Time
}
type cachedPage struct {
	expires time.Time
	page    resultPage
}
type lookup struct {
	Kind, Feed, Query, Language string
	OriginalLanguage            string `json:"originalLanguage,omitempty"`
	Page, Genre, Year, ID       int
	Season                      *int
	Sort                        string   `json:"sort,omitempty"`
	Status                      *int     `json:"status,omitempty"`
	VoteMin                     *int     `json:"voteMin,omitempty"`
	VoteCountMax                *int     `json:"voteCountMax,omitempty"`
	RatingMin                   *float64 `json:"ratingMin,omitempty"`
	RatingMax                   *float64 `json:"ratingMax,omitempty"`
	RuntimeMin                  *int     `json:"runtimeMin,omitempty"`
	RuntimeMax                  *int     `json:"runtimeMax,omitempty"`
	From                        string   `json:"from,omitempty"`
	To                          string   `json:"to,omitempty"`
	ExtraGenre                  int      `json:"extraGenre,omitempty"`
	Genres                      []int    `json:"genres,omitempty"`
	OriginCountry               string   `json:"originCountry,omitempty"`
	Region                      string   `json:"region,omitempty"`
}

var lang = regexp.MustCompile("^[a-z]{2}$")
var imagePath = regexp.MustCompile(`^/[A-Za-z0-9_-]{1,100}\.(jpg|png)$`)
var countryPattern = regexp.MustCompile(`^[A-Z]{2}$`)
var countryListPattern = regexp.MustCompile(`^[A-Z]{2}(\|[A-Z]{2}){0,7}$`)

func (q lookup) path() (string, error) {
	if (q.Kind != "movie" && q.Kind != "tv") || q.Page < 1 || q.Page > 500 || q.Genre < 0 || q.Genre > 99999 || q.Year != 0 && (q.Year < 1870 || q.Year > 2200) || q.Language != "" && !lang.MatchString(q.Language) || q.OriginalLanguage != "" && !lang.MatchString(q.OriginalLanguage) || len(q.Query) > 120 || q.ID < 0 || q.ID > 2147483647 || q.ExtraGenre < 0 || q.ExtraGenre > 99999 || len(q.Genres) > 6 || q.OriginCountry != "" && !countryListPattern.MatchString(q.OriginCountry) || q.Region != "" && !countryPattern.MatchString(q.Region) {
		return "", bad
	}
	for _, genre := range q.Genres {
		if genre <= 0 || genre > 99999 {
			return "", bad
		}
	}
	if q.RuntimeMin != nil && (*q.RuntimeMin < 0 || *q.RuntimeMin > 2000) || q.RuntimeMax != nil && (*q.RuntimeMax < 0 || *q.RuntimeMax > 2000) || q.RuntimeMin != nil && q.RuntimeMax != nil && *q.RuntimeMin > *q.RuntimeMax {
		return "", bad
	}
	if q.RatingMin != nil && (*q.RatingMin < 0 || *q.RatingMin > 10) || q.RatingMax != nil && (*q.RatingMax < 0 || *q.RatingMax > 10) || q.RatingMin != nil && q.RatingMax != nil && *q.RatingMin > *q.RatingMax {
		return "", bad
	}
	if q.VoteCountMax != nil && (*q.VoteCountMax < 0 || *q.VoteCountMax > 1000000) {
		return "", bad
	}
	values := url.Values{"page": {strconv.Itoa(q.Page)}}
	if q.Language != "" {
		values.Set("language", q.Language)
	}
	path := ""
	switch q.Feed {
	case "popular":
		path = q.Kind + "/popular"
	case "trending":
		path = "trending/" + q.Kind + "/week"
	case "trending_day":
		path = "trending/" + q.Kind + "/day"
	case "recent", "upcoming":
		if q.Kind != "movie" {
			return "", bad
		}
		path = "movie/upcoming"
		if q.Feed == "recent" {
			path = "movie/now_playing"
		}
		if q.Region != "" {
			values.Set("region", q.Region)
		}
	case "filter":
		path = "discover/" + q.Kind
		genres := make([]int, 0, len(q.Genres)+2)
		seen := map[int]bool{}
		addGenre := func(id int) {
			if id == 0 || seen[id] {
				return
			}
			seen[id] = true
			genres = append(genres, id)
		}
		addGenre(q.Genre)
		addGenre(q.ExtraGenre)
		for _, id := range q.Genres {
			addGenre(id)
		}
		if len(genres) > 0 {
			parts := make([]string, len(genres))
			for i, id := range genres {
				parts[i] = strconv.Itoa(id)
			}
			values.Set("with_genres", strings.Join(parts, ","))
		}
		if q.OriginalLanguage != "" {
			values.Set("with_original_language", q.OriginalLanguage)
		}
		if q.OriginCountry != "" {
			values.Set("with_origin_country", q.OriginCountry)
		}
		if q.Year != 0 {
			key := "primary_release_year"
			if q.Kind == "tv" {
				key = "first_air_date_year"
			}
			values.Set(key, strconv.Itoa(q.Year))
		}
		if q.Sort != "" {
			allowed := map[string]bool{
				"recommended": true, "popularity.desc": true, "popularity.asc": true,
				"vote_average.desc": true, "vote_average.asc": true,
				"primary_release_date.desc": true, "primary_release_date.asc": true,
				"first_air_date.desc": true, "first_air_date.asc": true,
				"release_date.desc": true,
			}
			if !allowed[q.Sort] {
				return "", bad
			}
			sortValue := q.Sort
			if sortValue == "recommended" {
				sortValue = "popularity.desc"
			}
			values.Set("sort_by", sortValue)
		}
		if q.Status != nil {
			if *q.Status < 0 || *q.Status > 5 {
				return "", bad
			}
			values.Set("with_status", strconv.Itoa(*q.Status))
		}
		if q.VoteMin != nil {
			if *q.VoteMin < 0 || *q.VoteMin > 100000 {
				return "", bad
			}
			values.Set("vote_count.gte", strconv.Itoa(*q.VoteMin))
		}
		if q.VoteCountMax != nil {
			values.Set("vote_count.lte", strconv.Itoa(*q.VoteCountMax))
		}
		if q.RatingMin != nil {
			values.Set("vote_average.gte", strconv.FormatFloat(*q.RatingMin, 'f', 2, 64))
		}
		if q.RatingMax != nil {
			values.Set("vote_average.lte", strconv.FormatFloat(*q.RatingMax, 'f', 2, 64))
		}
		if q.RuntimeMin != nil {
			values.Set("with_runtime.gte", strconv.Itoa(*q.RuntimeMin))
		}
		if q.RuntimeMax != nil {
			values.Set("with_runtime.lte", strconv.Itoa(*q.RuntimeMax))
		}
		for _, date := range []string{q.From, q.To} {
			if date != "" && !regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`).MatchString(date) {
				return "", bad
			}
		}
		if q.From != "" {
			key := "primary_release_date.gte"
			if q.Kind == "tv" {
				key = "first_air_date.gte"
			}
			values.Set(key, q.From)
		}
		if q.To != "" {
			key := "primary_release_date.lte"
			if q.Kind == "tv" {
				key = "first_air_date.lte"
			}
			values.Set(key, q.To)
		}
	case "search":
		if strings.TrimSpace(q.Query) == "" {
			return "", bad
		}
		path = "search/" + q.Kind
		values.Set("query", q.Query)
	case "details":
		if q.ID == 0 {
			return "", bad
		}
		path = q.Kind + "/" + strconv.Itoa(q.ID)
		logoLanguages := "en,null"
		if q.Language != "" {
			logoLanguages = q.Language + ",en,null"
		}
		values = url.Values{"append_to_response": {"credits,recommendations,images,videos,external_ids"}, "include_image_language": {logoLanguages}}
		if q.Language != "" {
			values.Set("language", q.Language)
		}
		if q.Season != nil {
			if q.Kind != "tv" || *q.Season < 0 || *q.Season > 999 {
				return "", bad
			}
			path += "/season/" + strconv.Itoa(*q.Season)
			values = nil
		}
	default:
		return "", bad
	}
	return path + "?" + values.Encode(), nil
}

type person struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Character   string `json:"character"`
	Job         string `json:"job"`
	ProfilePath string `json:"profile_path"`
}
type video struct {
	Site     string `json:"site"`
	Key      string `json:"key"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Lang     string `json:"iso_639_1"`
	Official bool   `json:"official"`
}
type image struct {
	Path string  `json:"file_path"`
	Lang *string `json:"iso_639_1"`
}
type part struct {
	ID, Runtime    int
	Name, Overview string
	Number         int     `json:"episode_number"`
	Season         int     `json:"season_number"`
	Still          string  `json:"still_path"`
	Poster         string  `json:"poster_path"`
	Date           string  `json:"air_date"`
	EpisodeCount   int     `json:"episode_count"`
	Rating         float64 `json:"vote_average"`
}

func (p part) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		ID, Runtime    int
		Name, Overview string
		Season, Number int
		Still, Date    string
		Poster         string  `json:"Poster,omitempty"`
		EpisodeCount   int     `json:"EpisodeCount,omitempty"`
		Rating         float64 `json:"Rating,omitempty"`
	}{p.ID, p.Runtime, p.Name, p.Overview, p.Season, p.Number, p.Still, p.Date, p.Poster, p.EpisodeCount, p.Rating})
}

type rawTitle struct {
	ID, Runtime           int
	Name, Title, Overview string
	OriginalTitle         string `json:"original_title"`
	OriginalName          string `json:"original_name"`
	Adult                 bool
	GenreIDs              []int   `json:"genre_ids"`
	Release               string  `json:"release_date"`
	First                 string  `json:"first_air_date"`
	Language              string  `json:"original_language"`
	Poster                string  `json:"poster_path"`
	Backdrop              string  `json:"backdrop_path"`
	Rating                float64 `json:"vote_average"`
	Votes                 int     `json:"vote_count"`
	Popularity            float64 `json:"popularity"`
	Status                string  `json:"status"`
	NextEpisode           *part   `json:"next_episode_to_air"`
	LastEpisode           *part   `json:"last_episode_to_air"`
	Times                 []int   `json:"episode_run_time"`
	IMDB                  string  `json:"imdb_id"`
	ExternalIDs           struct {
		IMDB string `json:"imdb_id"`
	} `json:"external_ids"`
	Genres            []struct{ Name string }
	BelongsCollection *struct {
		ID           int    `json:"id"`
		Name         string `json:"name"`
		PosterPath   string `json:"poster_path"`
		BackdropPath string `json:"backdrop_path"`
	} `json:"belongs_to_collection"`
	Seasons, Episodes []part
	Credits           struct{ Cast, Crew []person }
	Recommendations   struct{ Results []rawTitle }
	Images            struct{ Logos []image }   `json:"images"`
	Videos            struct{ Results []video } `json:"videos"`
}
type credit struct {
	ID      int    `json:"ID,omitempty"`
	Name    string `json:"Name"`
	Role    string `json:"Role"`
	Profile string `json:"Profile,omitempty"`
}
type episode struct {
	ID       int    `json:"ID"`
	Name     string `json:"Name"`
	Overview string `json:"Overview"`
	Season   int    `json:"Season"`
	Number   int    `json:"Number"`
	Runtime  int    `json:"Runtime"`
	Still    string `json:"Still,omitempty"`
	Date     string `json:"Date,omitempty"`
}
type trailer struct {
	Name     string `json:"Name"`
	Key      string `json:"Key"`
	Site     string `json:"Site"`
	Language string `json:"Language,omitempty"`
	Official bool   `json:"Official,omitempty"`
}
type collectionRef struct {
	ID       int    `json:"id"`
	Name     string `json:"name"`
	Poster   string `json:"poster,omitempty"`
	Backdrop string `json:"backdrop,omitempty"`
}

type media struct {
	ID                                               string `json:"id"`
	Name, Date, Language, Overview, Poster, Backdrop string
	OriginalTitle                                    string `json:"OriginalTitle,omitempty"`
	Anime                                            bool   `json:"Anime,omitempty"`
	Logo                                             string `json:"Logo,omitempty"`
	IMDB                                             string `json:"IMDB,omitempty"`
	Runtime                                          int
	Rating                                           *float64
	Votes                                            int     `json:"Votes,omitempty"`
	Popularity                                       float64 `json:"Popularity,omitempty"`
	Status                                           string  `json:"Status,omitempty"`
	NextEpisode                                      *part   `json:"NextEpisode,omitempty"`
	LastEpisode                                      *part   `json:"LastEpisode,omitempty"`
	Genres                                           []string
	Cast                                             []credit  `json:"Cast,omitempty"`
	Crew                                             []string  `json:"Crew,omitempty"`
	CrewCredits                                      []credit  `json:"CrewCredits,omitempty"`
	Trailers                                         []trailer `json:"Trailers,omitempty"`
	Seasons, Episodes                                []part
	Related                                          []media
	Collection                                       *collectionRef `json:"Collection,omitempty"`
}
type resultPage struct {
	Items []media
	More  bool
}

func clean(s string, n int) string {
	if len(s) > n {
		return ""
	}
	return strings.TrimSpace(s)
}

var kidsMovieRatings = map[string]bool{"G": true, "PG": true}
var kidsTVRatings = map[string]bool{"TV-Y": true, "TV-Y7": true, "TV-Y7-FV": true, "TV-G": true, "TV-PG": true}

func (c *catalogue) kidsAllowed(ctx context.Context, mediaID string) bool {
	parts := strings.Split(mediaID, ":")
	if len(parts) != 3 || parts[0] != "tmdb" || (parts[1] != "movie" && parts[1] != "tv") || !keyPattern.MatchString(mediaID) {
		return false
	}
	num, err := strconv.Atoi(parts[2])
	if err != nil || num <= 0 || num > 2147483647 {
		return false
	}
	c.certMu.Lock()
	if entry, ok := c.certs[mediaID]; ok && time.Now().Before(entry.expires) {
		c.certMu.Unlock()
		return entry.allowed
	}
	c.certMu.Unlock()
	allowed := false
	if c.token != "" {
		path := "/movie/" + strconv.Itoa(num) + "?append_to_response=release_dates"
		if parts[1] == "tv" {
			path = "/tv/" + strconv.Itoa(num) + "?append_to_response=content_ratings"
		}
		req, reqErr := http.NewRequestWithContext(ctx, "GET", "https://api.themoviedb.org/3"+path, nil)
		if reqErr == nil {
			req.Header.Set("Authorization", "Bearer "+c.token)
			if res, doErr := c.client.Do(req); doErr == nil {
				defer res.Body.Close()
				if res.StatusCode == 200 {
					body, readErr := io.ReadAll(io.LimitReader(res.Body, (1<<20)+1))
					if readErr == nil && len(body) <= 1<<20 {
						allowed = parseKidsCertification(parts[1], body)
					}
				}
			}
		}
	}
	c.certMu.Lock()
	if c.certs == nil || len(c.certs) >= 4096 {
		c.certs = make(map[string]certEntry)
	}
	c.certs[mediaID] = certEntry{allowed: allowed, expires: time.Now().Add(6 * time.Hour)}
	c.certMu.Unlock()
	return allowed
}

func parseKidsCertification(kind string, body []byte) bool {
	countries := map[string]bool{"US": true, "GB": true, "CA": true}
	allowed := kidsMovieRatings
	if kind == "tv" {
		allowed = kidsTVRatings
	}
	found := false
	if kind == "movie" {
		var raw struct {
			ReleaseDates struct {
				Results []struct {
					Country string                           `json:"iso_3166_1"`
					Dates   []struct{ Certification string } `json:"release_dates"`
				} `json:"results"`
			} `json:"release_dates"`
		}
		if json.Unmarshal(body, &raw) != nil {
			return false
		}
		for _, country := range raw.ReleaseDates.Results {
			if !countries[country.Country] {
				continue
			}
			for _, release := range country.Dates {
				cert := strings.ToUpper(strings.TrimSpace(release.Certification))
				if cert == "" {
					continue
				}
				found = true
				if !allowed[cert] {
					return false
				}
			}
		}
	} else {
		var raw struct {
			Results []struct {
				Country string `json:"iso_3166_1"`
				Rating  string `json:"rating"`
			} `json:"results"`
		}
		if json.Unmarshal(body, &raw) != nil {
			return false
		}
		for _, result := range raw.Results {
			if !countries[result.Country] {
				continue
			}
			cert := strings.ToUpper(strings.TrimSpace(result.Rating))
			if cert == "" {
				continue
			}
			found = true
			if !allowed[cert] {
				return false
			}
		}
	}
	return found
}

func (c *catalogue) kidsFilter(ctx context.Context, items []media) []media {
	if len(items) == 0 {
		return items
	}
	ids := map[string]bool{}
	add := func(list []media) {
		for _, item := range list {
			ids[item.ID] = true
			for _, related := range item.Related {
				ids[related.ID] = true
			}
		}
	}
	add(items)
	allowed := make(map[string]bool, len(ids))
	var allowedMu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for id := range ids {
		id := id
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				return
			}
			result := c.kidsAllowed(ctx, id)
			allowedMu.Lock()
			allowed[id] = result
			allowedMu.Unlock()
		}()
	}
	wg.Wait()
	out := make([]media, 0, len(items))
	for _, item := range items {
		if !allowed[item.ID] {
			continue
		}
		if len(item.Related) > 0 {
			related := make([]media, 0, len(item.Related))
			for _, entry := range item.Related {
				if allowed[entry.ID] {
					related = append(related, entry)
				}
			}
			item.Related = related
		}
		out = append(out, item)
	}
	return out
}

func profileSystemKind(ctx context.Context, tx pgx.Tx, account, profile string) (string, error) {
	var kind string
	err := tx.QueryRow(ctx, "SELECT system_kind FROM profiles WHERE id::text=$1 AND account_id=$2", profile, account).Scan(&kind)
	return kind, err
}

func (c *catalogue) fetchKidsPage(ctx context.Context, q lookup) (resultPage, error) {
	if q.Feed == "details" {
		if !c.kidsAllowed(ctx, "tmdb:"+q.Kind+":"+strconv.Itoa(q.ID)) {
			return resultPage{}, failure{403, "kids_content_blocked"}
		}
		path, err := q.path()
		if err != nil {
			return resultPage{}, err
		}
		page, err := c.fetch(ctx, path, q)
		if err != nil {
			return page, err
		}
		page.Items = c.kidsFilter(ctx, page.Items)
		return page, nil
	}
	result := resultPage{Items: []media{}}
	seen := map[string]bool{}
	more := false
	for offset := 0; offset < 3; offset++ {
		next := q
		next.Page += offset
		if next.Page > 500 {
			break
		}
		path, err := next.path()
		if err != nil {
			return resultPage{}, err
		}
		page, err := c.fetch(ctx, path, next)
		if err != nil {
			return resultPage{}, err
		}
		if offset == 0 {
			more = page.More
		}
		for _, item := range c.kidsFilter(ctx, page.Items) {
			if !seen[item.ID] {
				seen[item.ID] = true
				result.Items = append(result.Items, item)
			}
		}
		if len(result.Items) >= 8 || !page.More {
			break
		}
	}
	result.More = more
	return result, nil
}

// TMDB list endpoints return genre_ids; map them to stable public genre names
// so list shelves can be ranked and explained without fetching every detail.
var tmdbGenreNames = map[int]string{
	12: "Adventure", 14: "Fantasy", 16: "Animation", 18: "Drama", 27: "Horror",
	28: "Action", 35: "Comedy", 36: "History", 37: "Western", 53: "Thriller",
	80: "Crime", 99: "Documentary", 878: "Science Fiction", 9648: "Mystery",
	10402: "Music", 10749: "Romance", 10751: "Family", 10752: "War",
	10759: "Action & Adventure", 10762: "Kids", 10763: "News", 10764: "Reality",
	10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk", 10768: "War & Politics",
	10770: "TV Movie",
}

func normalizePart(p part) (part, bool) {
	if p.Season < 0 || p.Season > 999 || p.Number < 0 || p.Number > 9999 || p.ID < 0 || p.ID > 2147483647 {
		return part{}, false
	}
	p.Name = clean(p.Name, 256)
	p.Overview = clean(p.Overview, 2048)
	p.Date = clean(p.Date, 10)
	if !imagePath.MatchString(p.Still) {
		p.Still = ""
	}
	if !imagePath.MatchString(p.Poster) {
		p.Poster = ""
	}
	if p.Rating < 0 || p.Rating > 10 {
		p.Rating = 0
	}
	return p, true
}

func normalize(t rawTitle, kind string, detail bool, preferred string) (media, bool) {
	name, date := t.Title, t.Release
	if kind == "tv" {
		name, date = t.Name, t.First
	}
	if t.Adult || t.ID <= 0 || t.ID > 2147483647 || clean(name, 256) == "" {
		return media{}, false
	}
	original := t.OriginalName
	if kind != "tv" {
		original = t.OriginalTitle
	}
	m := media{ID: "tmdb:" + kind + ":" + strconv.Itoa(t.ID), Name: name, Date: clean(date, 10), Language: clean(t.Language, 8), Overview: clean(t.Overview, 5000), Runtime: t.Runtime, Popularity: t.Popularity, Votes: t.Votes, Status: clean(t.Status, 40)}
	if original = clean(original, 256); original != "" && original != m.Name {
		m.OriginalTitle = original
	}
	if m.Language == "ja" && (slices.Contains(t.GenreIDs, 16) || slices.ContainsFunc(t.Genres, func(g struct{ Name string }) bool { return g.Name == "Animation" })) {
		m.Anime = true
	}
	if t.Votes > 0 && t.Rating >= 0 && t.Rating <= 10 {
		m.Rating = &t.Rating
	}
	if len(t.Genres) > 0 {
		for _, g := range t.Genres {
			if len(m.Genres) < 12 {
				if name := clean(g.Name, 80); name != "" {
					m.Genres = append(m.Genres, name)
				}
			}
		}
	} else {
		for _, id := range t.GenreIDs {
			if len(m.Genres) >= 12 {
				break
			}
			if name, ok := tmdbGenreNames[id]; ok && !slices.Contains(m.Genres, name) {
				m.Genres = append(m.Genres, name)
			}
		}
	}
	if t.NextEpisode != nil {
		if ep, ok := normalizePart(*t.NextEpisode); ok && ep.Season > 0 && ep.Number > 0 {
			m.NextEpisode = &ep
		}
	}
	if t.LastEpisode != nil {
		if ep, ok := normalizePart(*t.LastEpisode); ok && ep.Season > 0 && ep.Number > 0 {
			m.LastEpisode = &ep
		}
	}
	if m.Runtime == 0 && len(t.Times) > 0 {
		m.Runtime = t.Times[0]
	}
	imdb := clean(t.IMDB, 20)
	if imdb == "" {
		imdb = clean(t.ExternalIDs.IMDB, 20)
	}
	if regexp.MustCompile(`^tt[0-9]{6,12}$`).MatchString(imdb) {
		m.IMDB = imdb
	}
	if imagePath.MatchString(t.Poster) {
		m.Poster = t.Poster
	}
	if imagePath.MatchString(t.Backdrop) {
		m.Backdrop = t.Backdrop
	}
	if !detail {
		return m, true
	}
	for _, p := range t.Credits.Cast {
		if len(m.Cast) < 12 {
			name := clean(p.Name, 128)
			if name != "" {
				profile := ""
				if imagePath.MatchString(p.ProfilePath) {
					profile = p.ProfilePath
				}
				m.Cast = append(m.Cast, credit{ID: p.ID, Name: name, Role: clean(p.Character, 128), Profile: profile})
			}
		}
	}
	for _, p := range t.Credits.Crew {
		if len(m.Crew) < 8 {
			job := clean(p.Job, 80)
			name := clean(p.Name, 128)
			if name != "" && (job == "Director" || job == "Creator" || job == "Writer" || len(m.Crew) < 4) {
				m.Crew = append(m.Crew, name+" · "+job)
				profile := ""
				if imagePath.MatchString(p.ProfilePath) {
					profile = p.ProfilePath
				}
				m.CrewCredits = append(m.CrewCredits, credit{ID: p.ID, Name: name, Role: job, Profile: profile})
			}
		}
	}
	for _, s := range t.Seasons {
		if s.Season >= 0 && s.Season <= 999 && len(m.Seasons) < 100 {
			poster := ""
			if imagePath.MatchString(s.Poster) {
				poster = s.Poster
			}
			m.Seasons = append(m.Seasons, part{Name: clean(s.Name, 256), Season: s.Season, Date: clean(s.Date, 10), Poster: poster, EpisodeCount: s.EpisodeCount})
		}
	}
	videoKey := regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	type rankedVideo struct {
		video video
		index int
	}
	preferredLang := preferred
	if preferredLang == "" {
		preferredLang = "en"
	}
	languageRank := func(code string) int {
		switch {
		case code == "":
			return 3
		case strings.EqualFold(code, preferredLang):
			return 0
		case strings.EqualFold(code, t.Language):
			return 1
		case strings.EqualFold(code, "en"):
			return 2
		default:
			return 4
		}
	}
	var ranked []rankedVideo
	for _, v := range t.Videos.Results {
		if v.Site == "YouTube" && (v.Type == "Trailer" || v.Type == "Teaser") && len(v.Key) >= 6 && len(v.Key) <= 32 && videoKey.MatchString(v.Key) {
			ranked = append(ranked, rankedVideo{video: v, index: len(ranked)})
		}
	}
	slices.SortStableFunc(ranked, func(a, b rankedVideo) int {
		if d := languageRank(a.video.Lang) - languageRank(b.video.Lang); d != 0 {
			return d
		}
		if a.video.Official != b.video.Official {
			if a.video.Official {
				return -1
			}
			return 1
		}
		if a.video.Type != b.video.Type {
			if a.video.Type == "Trailer" {
				return -1
			}
			return 1
		}
		if a.index < b.index {
			return -1
		}
		if a.index > b.index {
			return 1
		}
		return 0
	})
	for _, item := range ranked {
		if len(m.Trailers) >= 4 {
			break
		}
		v := item.video
		m.Trailers = append(m.Trailers, trailer{Name: clean(v.Name, 120), Key: v.Key, Site: v.Site, Language: clean(v.Lang, 8), Official: v.Official})
	}
	if t.BelongsCollection != nil && t.BelongsCollection.ID > 0 && t.BelongsCollection.ID <= 2147483647 {
		name := clean(t.BelongsCollection.Name, 200)
		if name != "" {
			ref := &collectionRef{ID: t.BelongsCollection.ID, Name: name}
			if imagePath.MatchString(t.BelongsCollection.PosterPath) {
				ref.Poster = t.BelongsCollection.PosterPath
			}
			if imagePath.MatchString(t.BelongsCollection.BackdropPath) {
				ref.Backdrop = t.BelongsCollection.BackdropPath
			}
			m.Collection = ref
		}
	}
	m.Logo = pickLogo(t.Images.Logos, preferred, t.Language)
	m.Related = normalizeList(t.Recommendations.Results, kind)
	return m, true
}
func pickLogo(logos []image, preferred, original string) string {
	fallback, english, originalLogo := "", "", ""
	for _, l := range logos {
		if !imagePath.MatchString(l.Path) {
			continue
		}
		language := ""
		if l.Lang != nil {
			language = *l.Lang
		}
		if preferred != "" && language == preferred {
			return l.Path
		}
		if original != "" && language == original && originalLogo == "" {
			originalLogo = l.Path
		}
		if language == "en" && english == "" {
			english = l.Path
		}
		if fallback == "" {
			fallback = l.Path
		}
	}
	if originalLogo != "" {
		return originalLogo
	}
	if english != "" {
		return english
	}
	return fallback
}
func normalizeList(rows []rawTitle, kind string) []media {
	items := []media{}
	seen := map[string]bool{}
	for _, t := range rows {
		if m, ok := normalize(t, kind, false, ""); ok && !seen[m.ID] {
			items = append(items, m)
			seen[m.ID] = true
		}
		if len(items) == 20 {
			break
		}
	}
	return items
}

type rawPersonCredit struct {
	ID         int     `json:"id"`
	Title      string  `json:"title"`
	Name       string  `json:"name"`
	Release    string  `json:"release_date"`
	First      string  `json:"first_air_date"`
	Poster     string  `json:"poster_path"`
	Backdrop   string  `json:"backdrop_path"`
	MediaType  string  `json:"media_type"`
	Character  string  `json:"character"`
	Job        string  `json:"job"`
	Department string  `json:"department"`
	Language   string  `json:"original_language"`
	GenreIDs   []int   `json:"genre_ids"`
	Overview   string  `json:"overview"`
	Popularity float64 `json:"popularity"`
	Rating     float64 `json:"vote_average"`
}
type personCredit struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Date       string   `json:"date"`
	Poster     string   `json:"poster"`
	Backdrop   string   `json:"backdrop"`
	MediaType  string   `json:"mediaType"`
	Character  string   `json:"character,omitempty"`
	Job        string   `json:"job,omitempty"`
	Department string   `json:"department,omitempty"`
	Language   string   `json:"language,omitempty"`
	Overview   string   `json:"overview,omitempty"`
	Popularity float64  `json:"popularity"`
	Rating     *float64 `json:"rating"`
	Anime      bool     `json:"anime,omitempty"`
}
type personDetails struct {
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	Biography    string         `json:"biography"`
	Birthday     string         `json:"birthday,omitempty"`
	Deathday     string         `json:"deathday,omitempty"`
	PlaceOfBirth string         `json:"placeOfBirth,omitempty"`
	KnownFor     string         `json:"knownForDepartment,omitempty"`
	Profile      string         `json:"profile,omitempty"`
	Credits      []personCredit `json:"credits"`
}

func (c *catalogue) fetchPerson(ctx context.Context, id int) (personDetails, error) {
	var zero personDetails
	if id <= 0 || id > 2147483647 {
		return zero, bad
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.themoviedb.org/3/person/"+strconv.Itoa(id)+"?append_to_response=combined_credits,images,external_ids&language=en", nil)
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
	b, err := io.ReadAll(io.LimitReader(res.Body, (1<<20)+1))
	if err != nil || len(b) > 1<<20 {
		return zero, unavailable
	}
	var raw struct {
		ID           int                                    `json:"id"`
		Name         string                                 `json:"name"`
		Biography    string                                 `json:"biography"`
		Birthday     string                                 `json:"birthday"`
		Deathday     string                                 `json:"deathday"`
		PlaceOfBirth string                                 `json:"place_of_birth"`
		Department   string                                 `json:"known_for_department"`
		ProfilePath  string                                 `json:"profile_path"`
		Images       struct{ Profiles []image }             `json:"images"`
		Combined     struct{ Cast, Crew []rawPersonCredit } `json:"combined_credits"`
	}
	if json.Unmarshal(b, &raw) != nil || raw.ID != id || clean(raw.Name, 160) == "" {
		return zero, unavailable
	}
	profile := ""
	if imagePath.MatchString(raw.ProfilePath) {
		profile = raw.ProfilePath
	} else {
		for _, img := range raw.Images.Profiles {
			if imagePath.MatchString(img.Path) {
				profile = img.Path
				break
			}
		}
	}
	out := personDetails{
		ID:           "tmdb:person:" + strconv.Itoa(id),
		Name:         clean(raw.Name, 160),
		Biography:    clean(raw.Biography, 5000),
		Birthday:     clean(raw.Birthday, 20),
		Deathday:     clean(raw.Deathday, 20),
		PlaceOfBirth: clean(raw.PlaceOfBirth, 160),
		KnownFor:     clean(raw.Department, 80),
		Profile:      profile,
		Credits:      []personCredit{},
	}
	seen := map[string]bool{}
	add := func(raw rawPersonCredit, kind string) {
		if len(out.Credits) >= 100 || raw.ID <= 0 || raw.ID > 2147483647 || !keyPattern.MatchString(kind) && kind != "movie" && kind != "tv" {
			return
		}
		name := raw.Title
		date := raw.Release
		if kind == "tv" {
			name = raw.Name
			date = raw.First
		}
		name = clean(name, 256)
		if name == "" {
			return
		}
		id := "tmdb:" + kind + ":" + strconv.Itoa(raw.ID)
		if seen[id] {
			return
		}
		seen[id] = true
		credit := personCredit{
			ID: id, Name: name, Date: clean(date, 10), MediaType: kind,
			Character: clean(raw.Character, 128), Job: clean(raw.Job, 80), Department: clean(raw.Department, 80),
			Language: clean(raw.Language, 8), Overview: clean(raw.Overview, 2000), Popularity: raw.Popularity,
			Anime: raw.Language == "ja" && slices.Contains(raw.GenreIDs, 16),
		}
		if imagePath.MatchString(raw.Poster) {
			credit.Poster = raw.Poster
		}
		if imagePath.MatchString(raw.Backdrop) {
			credit.Backdrop = raw.Backdrop
		}
		if raw.Rating >= 0 && raw.Rating <= 10 {
			rating := raw.Rating
			credit.Rating = &rating
		}
		out.Credits = append(out.Credits, credit)
	}
	for _, credit := range raw.Combined.Cast {
		if credit.MediaType == "movie" || credit.MediaType == "tv" {
			add(credit, credit.MediaType)
		}
	}
	for _, credit := range raw.Combined.Crew {
		if credit.MediaType == "movie" || credit.MediaType == "tv" {
			add(credit, credit.MediaType)
		}
	}
	slices.SortFunc(out.Credits, func(a, b personCredit) int {
		if a.Popularity > b.Popularity {
			return -1
		}
		if a.Popularity < b.Popularity {
			return 1
		}
		return strings.Compare(a.Name, b.Name)
	})
	return out, nil
}
func (a *api) person(r *http.Request, u db.AuthenticateRow) (any, error) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 || id > 2147483647 {
		return nil, bad
	}
	ctx := r.Context()
	kids := false
	if err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, r.PathValue("profile")); err != nil {
			return err
		}
		if err := ensureBuiltinProviders(ctx, tx, r.PathValue("profile")); err != nil {
			return err
		}
		kind, err := profileSystemKind(ctx, tx, u.Account, r.PathValue("profile"))
		if err != nil {
			return err
		}
		kids = kind == "kids"
		var enabled bool
		err = tx.QueryRow(ctx, "SELECT enabled AND NOT removed FROM profile_providers WHERE profile_id=$1 AND provider='tmdb'", r.PathValue("profile")).Scan(&enabled)
		if err == nil && !enabled {
			return failure{403, "provider_disabled"}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	if kids {
		return nil, failure{403, "kids_content_blocked"}
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("tmdb:"+u.Account, 60) || !a.allow("tmdb", 180) {
		return nil, busy
	}
	return a.tmdb.fetchPerson(ctx, id)
}

type personSearchResult struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Profile    string   `json:"profile,omitempty"`
	Department string   `json:"department,omitempty"`
	KnownFor   []string `json:"knownFor,omitempty"`
}

func (c *catalogue) people(ctx context.Context, path string) ([]personSearchResult, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.themoviedb.org/3/"+path, nil)
	if err != nil {
		return nil, unavailable
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := c.client.Do(req)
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
	b, err := io.ReadAll(io.LimitReader(res.Body, (1<<20)+1))
	if err != nil || len(b) > 1<<20 {
		return nil, unavailable
	}
	var raw struct {
		Results []struct {
			ID          int    `json:"id"`
			Name        string `json:"name"`
			ProfilePath string `json:"profile_path"`
			Department  string `json:"known_for_department"`
			Adult       bool   `json:"adult"`
			KnownFor    []struct{ Title, Name string }
		}
	}
	if json.Unmarshal(b, &raw) != nil || raw.Results == nil {
		return nil, unavailable
	}
	out := []personSearchResult{}
	for _, p := range raw.Results {
		name := clean(p.Name, 160)
		if p.Adult || p.ID <= 0 || p.ID > 2147483647 || name == "" {
			continue
		}
		item := personSearchResult{ID: "tmdb:person:" + strconv.Itoa(p.ID), Name: name, Department: clean(p.Department, 80)}
		if imagePath.MatchString(p.ProfilePath) {
			item.Profile = p.ProfilePath
		}
		for _, credit := range p.KnownFor {
			title := clean(credit.Title, 180)
			if title == "" {
				title = clean(credit.Name, 180)
			}
			if title != "" && len(item.KnownFor) < 4 && !slices.Contains(item.KnownFor, title) {
				item.KnownFor = append(item.KnownFor, title)
			}
		}
		out = append(out, item)
		if len(out) >= 20 {
			break
		}
	}
	return out, nil
}

func (c *catalogue) searchPeople(ctx context.Context, query string, page int, language string) ([]personSearchResult, error) {
	values := url.Values{"query": {query}, "page": {strconv.Itoa(page)}, "include_adult": {"false"}}
	if language != "" {
		values.Set("language", language)
	}
	return c.people(ctx, "search/person?"+values.Encode())
}

func (c *catalogue) popularPeople(ctx context.Context, language string, page int) ([]personSearchResult, error) {
	values := url.Values{"page": {strconv.Itoa(page)}}
	if language != "" {
		values.Set("language", language)
	}
	return c.people(ctx, "person/popular?"+values.Encode())
}
func (a *api) publicPersonSearch(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct {
		Query    string `json:"query"`
		Language string `json:"language"`
		Page     int    `json:"page"`
	}
	if decode(r, &b) != nil || strings.TrimSpace(b.Query) == "" || len(b.Query) > 120 || b.Page < 1 || b.Page > 50 || b.Language != "" && !lang.MatchString(b.Language) {
		return nil, bad
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("public-tmdb:"+a.clientIP(r), 60) || !a.allow("public-tmdb", 240) {
		return nil, busy
	}
	return a.tmdb.searchPeople(r.Context(), strings.TrimSpace(b.Query), b.Page, b.Language)
}
func (a *api) publicDiscovery(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var q lookup
	if decode(r, &q) != nil {
		return nil, bad
	}
	path, err := q.path()
	if err != nil {
		return nil, err
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("public-tmdb:"+a.clientIP(r), 60) || !a.allow("public-tmdb", 240) {
		return nil, busy
	}
	return a.tmdb.fetch(r.Context(), path, q)
}
func (a *api) publicPerson(r *http.Request, _ db.AuthenticateRow) (any, error) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 || id > 2147483647 {
		return nil, bad
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("public-tmdb:"+a.clientIP(r), 60) || !a.allow("public-tmdb", 240) {
		return nil, busy
	}
	return a.tmdb.fetchPerson(r.Context(), id)
}
func (a *api) discovery(r *http.Request, u db.AuthenticateRow) (any, error) {
	var q lookup
	if decode(r, &q) != nil {
		return nil, bad
	}
	path, err := q.path()
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	kids := false
	if err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, r.PathValue("profile")); err != nil {
			return err
		}
		if err := ensureBuiltinProviders(ctx, tx, r.PathValue("profile")); err != nil {
			return err
		}
		kind, err := profileSystemKind(ctx, tx, u.Account, r.PathValue("profile"))
		if err != nil {
			return err
		}
		kids = kind == "kids"
		var enabled bool
		err = tx.QueryRow(ctx, "SELECT enabled AND NOT removed FROM profile_providers WHERE profile_id=$1 AND provider='tmdb'", r.PathValue("profile")).Scan(&enabled)
		if err == nil && !enabled {
			return failure{403, "provider_disabled"}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	c := a.tmdb
	if c.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("tmdb:"+u.Account, 60) || !a.allow("tmdb", 180) {
		return nil, busy
	}
	var page resultPage
	if kids {
		page, err = c.fetchKidsPage(ctx, q)
	} else {
		page, err = c.fetch(ctx, path, q)
	}
	if err != nil {
		return nil, err
	}
	if q.Sort == "recommended" {
		signals, signalErr := a.loadProfileSignals(ctx, u, r.PathValue("profile"))
		if signalErr == nil {
			taste := buildTaste(signals, nil)
			settleAnchors(&taste, nil)
			scored := make([]scoredCandidate, len(page.Items))
			for i, item := range page.Items {
				score, reason, _ := scoreRecommendation(item, taste, a.recWeights, signals.Feedback)
				scored[i] = scoredCandidate{Media: item, Score: score, Reason: reason}
			}
			sort.SliceStable(scored, func(i, j int) bool {
				return scored[i].Score > scored[j].Score
			})
			for i := range scored {
				page.Items[i] = scored[i].Media
			}
		}
	}
	return page, nil
}
func (c *catalogue) fetch(ctx context.Context, path string, q lookup) (resultPage, error) {
	var empty resultPage
	// Never retain searches or caller-specific inputs in the process cache.
	cache := q.Feed != "search"
	if cache {
		c.mu.Lock()
		entry, ok := c.cache[path]
		c.mu.Unlock()
		if ok && time.Now().Before(entry.expires) {
			return entry.page, nil
		}
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.themoviedb.org/3/"+path, nil)
	if err != nil {
		return empty, unavailable
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := c.client.Do(req)
	if err != nil {
		return empty, unavailable
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return empty, busy
	}
	if res.StatusCode != 200 {
		return empty, unavailable
	}
	const limit = 1 << 20
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(b) > limit {
		return empty, unavailable
	}
	page := resultPage{Items: []media{}}
	if q.Feed == "details" {
		var t rawTitle
		if json.Unmarshal(b, &t) != nil {
			return empty, unavailable
		}
		if q.Season != nil {
			if len(t.Episodes) > 250 || t.Episodes == nil {
				return empty, unavailable
			}
			m := media{ID: "tmdb:tv:" + strconv.Itoa(q.ID)}
			for _, e := range t.Episodes {
				if e.Season != *q.Season || e.Number < 0 || e.ID <= 0 {
					return empty, unavailable
				}
				e.Name = clean(e.Name, 256)
				e.Overview = clean(e.Overview, 2048)
				e.Date = clean(e.Date, 10)
				if !imagePath.MatchString(e.Still) {
					e.Still = ""
				}
				if !imagePath.MatchString(e.Poster) {
					e.Poster = ""
				}
				if e.Rating < 0 || e.Rating > 10 {
					e.Rating = 0
				}
				m.Episodes = append(m.Episodes, e)
			}
			page.Items = append(page.Items, m)
		} else {
			m, ok := normalize(t, q.Kind, true, q.Language)
			if !ok || t.ID != q.ID {
				return empty, unavailable
			}
			page.Items = append(page.Items, m)
		}
	} else {
		var raw struct {
			Results []rawTitle
			Pages   int `json:"total_pages"`
		}
		if json.Unmarshal(b, &raw) != nil || raw.Results == nil {
			return empty, unavailable
		}
		if q.Feed == "search" {
			raw.Results = slices.DeleteFunc(raw.Results, func(t rawTitle) bool {
				date := t.Release
				if q.Kind == "tv" {
					date = t.First
				}
				return q.Year > 0 && !strings.HasPrefix(date, strconv.Itoa(q.Year)+"-") || q.Genre > 0 && !slices.Contains(t.GenreIDs, q.Genre) || q.OriginalLanguage != "" && t.Language != q.OriginalLanguage
			})
		}
		page.Items = normalizeList(raw.Results, q.Kind)
		page.More = q.Page < min(raw.Pages, 500)
	}
	if cache && q.Season == nil {
		c.mu.Lock()
		if c.cache == nil || len(c.cache) >= 24 {
			c.cache = make(map[string]cachedPage)
		}
		c.cache[path] = cachedPage{time.Now().Add(3 * time.Minute), page}
		c.mu.Unlock()
	}
	return page, nil
}
