package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func homeFixtureResponse(w http.ResponseWriter, status int, body string) {
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

func fixtureTMDBTransport(t *testing.T) fixtureTransport {
	t.Helper()
	recent := time.Now().UTC().AddDate(0, 0, -2).Format("2006-01-02")
	return fixtureTransport(func(r *http.Request) (*http.Response, error) {
		path := r.URL.Path
		q := r.URL.Query()
		reply := func(body string) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
		}
		if strings.HasPrefix(path, "/3/collection/55") {
			return reply(`{"id":55,"name":"Test Collection","poster_path":"/col55.jpg","backdrop_path":"/col55b.jpg","parts":[{"id":300,"title":"Watch Film","release_date":"2025-02-01","poster_path":"/m300.jpg","vote_average":8.6,"vote_count":1200,"popularity":500,"original_language":"fr","genre_ids":[35]},{"id":301,"title":"Saved Unique","release_date":"2022-02-02","poster_path":"/m301.jpg","vote_average":7.9,"vote_count":400,"popularity":150,"original_language":"en","genre_ids":[9648]}]}`)
		}
		if strings.HasPrefix(path, "/3/movie/") && q.Get("append_to_response") == "release_dates" {
			return reply(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"PG"}]}]}}`)
		}
		if strings.HasPrefix(path, "/3/tv/") && q.Get("append_to_response") == "content_ratings" {
			return reply(`{"results":[{"iso_3166_1":"US","rating":"TV-PG"}]}`)
		}
		if strings.Contains(path, "/season/") {
			return reply(fmt.Sprintf(`{"id":200,"name":"Season 1","episodes":[{"id":2001,"season_number":1,"episode_number":1,"name":"Pilot","overview":"First","still_path":"/e1.jpg","air_date":"2026-01-01","vote_average":8.0},{"id":2002,"season_number":1,"episode_number":2,"name":"Echo","overview":"Second","still_path":"/e2.jpg","air_date":"2026-01-08","vote_average":8.2}]}`))
		}
		parts := strings.Split(strings.TrimPrefix(path, "/3/"), "/")
		if len(parts) == 2 && (parts[0] == "movie" || parts[0] == "tv") && parts[1] != "" && strings.IndexFunc(parts[1], func(r rune) bool { return r < '0' || r > '9' }) < 0 {
			switch parts[1] {
			case "200":
				return reply(fmt.Sprintf(`{"id":200,"name":"Signal Show","original_name":"Signal Show","original_language":"en","first_air_date":"2024-01-01","overview":"A signal from deep space.","poster_path":"/tv200.jpg","backdrop_path":"/tv200b.jpg","vote_average":8.4,"vote_count":900,"popularity":400,"genre_ids":[18,878],"genres":[{"name":"Drama"},{"name":"Science Fiction"}],"next_episode_to_air":{"id":2009,"season_number":2,"episode_number":1,"name":"Next Signal","overview":"The next chapter.","air_date":"2027-02-01","still_path":"/next.jpg","vote_average":8.1},"last_episode_to_air":{"id":2002,"season_number":1,"episode_number":2,"name":"Echo","overview":"Second","air_date":%q,"still_path":"/e2.jpg","vote_average":8.2},"recommendations":{"results":[{"id":400,"title":"Related Film","release_date":"2024-05-01","poster_path":"/m400.jpg","backdrop_path":"/m400b.jpg","vote_average":8.0,"vote_count":700,"popularity":300,"original_language":"en","genre_ids":[878]}]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]},"seasons":[{"season_number":1,"name":"Season 1","poster_path":"/s1.jpg","episode_count":10,"air_date":"2024-01-01"}]}`, recent))
			case "201":
				return reply(fmt.Sprintf(`{"id":201,"name":"Other Show","original_name":"Other Show","original_language":"en","first_air_date":"2023-01-01","overview":"Another show.","poster_path":"/tv201.jpg","backdrop_path":"/tv201b.jpg","vote_average":7.8,"vote_count":300,"popularity":200,"genres":[{"name":"Drama"}],"last_episode_to_air":{"id":2012,"season_number":3,"episode_number":4,"name":"Finale","overview":"Recent.","air_date":%q,"still_path":"/e.jpg","vote_average":8.0},"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]}}`, recent))
			case "301":
				return reply(`{"id":301,"title":"Saved Unique","original_title":"Saved Unique","original_language":"en","release_date":"2022-02-02","overview":"A unique saved film.","poster_path":"/m301.jpg","backdrop_path":"/m301b.jpg","vote_average":7.9,"vote_count":400,"popularity":150,"genres":[{"name":"Mystery"}],"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]}}`)
			case "300":
				return reply(`{"id":300,"title":"Watch Film","original_title":"Watch Film","original_language":"fr","release_date":"2025-02-01","overview":"A saved film.","poster_path":"/m300.jpg","backdrop_path":"/m300b.jpg","vote_average":8.6,"vote_count":1200,"popularity":500,"runtime":110,"genres":[{"name":"Comedy"},{"name":"Drama"}],"belongs_to_collection":{"id":55,"name":"Test Collection","poster_path":"/col55.jpg","backdrop_path":"/col55b.jpg"},"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]}}`)
			case "400":
				return reply(`{"id":400,"title":"Related Film","original_language":"en","release_date":"2024-05-01","overview":"Related.","poster_path":"/m400.jpg","backdrop_path":"/m400b.jpg","vote_average":8.0,"vote_count":700,"popularity":300,"genres":[{"name":"Science Fiction"}],"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]}}`)
			default:
				id, _ := strconv.Atoi(parts[1])
				if parts[0] == "tv" {
					return reply(fmt.Sprintf(`{"id":%d,"name":"Series %d","original_name":"Series %d","original_language":"en","first_air_date":"2025-01-01","overview":"Series fixture.","poster_path":"/tv%d.jpg","backdrop_path":"/tv%db.jpg","vote_average":7.8,"vote_count":400,"popularity":200,"runtime":45,"genres":[{"name":"Drama"},{"name":"Comedy"}],"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]},"seasons":[{"season_number":1,"name":"Season 1","poster_path":"/s1.jpg","episode_count":10,"air_date":"2025-01-01"}]}`, id, id, id, id, id))
				}
				return reply(fmt.Sprintf(`{"id":%d,"title":"Film %d","original_title":"Film %d","original_language":"en","release_date":"2025-01-01","overview":"Movie fixture.","poster_path":"/m%d.jpg","backdrop_path":"/m%db.jpg","vote_average":7.9,"vote_count":500,"popularity":300,"runtime":110,"genres":[{"name":"Comedy"},{"name":"Drama"}],"recommendations":{"results":[]},"credits":{"cast":[],"crew":[]},"images":{"logos":[]},"videos":{"results":[]}}`, id, id, id, id, id))
			}
		}
		if strings.Contains(path, "/person/popular") || strings.Contains(path, "/search/person") {
			return reply(`{"results":[{"id":55,"name":"Ava Director","profile_path":"/p55.jpg","known_for_department":"Directing","known_for":[{"title":"Signal Show"}]},{"id":56,"name":"Lee Actor","profile_path":"/p56.jpg","known_for_department":"Acting","known_for":[{"title":"Watch Film"}]}]}`)
		}
		// List/feed responses. Vary the first id per feed so shelves have
		// deterministic but distinct catalogue rows.
		base := 1000
		if strings.Contains(path, "tv") {
			base = 2000
		}
		if strings.Contains(path, "upcoming") || strings.Contains(path, "now_playing") {
			base = 3000
		}
		if strings.Contains(path, "filter") {
			base = 4000
		}
		items := []string{}
		for i := 0; i < 24; i++ {
			id := base + i
			genres := []int{18, 878}
			if i%3 == 0 {
				genres = []int{35}
			}
			if i%5 == 0 {
				genres = append(genres, 16)
			}
			genreParts := make([]string, len(genres))
			for j, genre := range genres {
				genreParts[j] = fmt.Sprintf("%d", genre)
			}
			genreJSON := "[" + strings.Join(genreParts, ",") + "]"
			if strings.Contains(path, "tv") || strings.Contains(path, "discover/tv") || strings.Contains(path, "trending/tv") {
				items = append(items, fmt.Sprintf(`{"id":%d,"name":"Series %d","original_name":"Series %d","first_air_date":"2025-01-0%d","original_language":"ja","poster_path":"/tv%d.jpg","backdrop_path":"/tv%db.jpg","vote_average":%.1f,"vote_count":%d,"popularity":%d,"genre_ids":%s}`, id, id, id, i%9+1, id, id, 6.5+float64(i%4), 100+i*10, 100+i*20, genreJSON))
			} else {
				items = append(items, fmt.Sprintf(`{"id":%d,"title":"Film %d","original_title":"Film %d","release_date":"2025-01-0%d","original_language":"en","poster_path":"/m%d.jpg","backdrop_path":"/m%db.jpg","vote_average":%.1f,"vote_count":%d,"popularity":%d,"genre_ids":%s}`, id, id, id, i%9+1, id, id, 6.5+float64(i%4), 100+i*10, 100+i*20, genreJSON))
			}
		}
		return reply(`{"results":[` + strings.Join(items, ",") + `],"total_pages":4}`)
	})
}

func TestHomeAPIIntegration(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable database")
	}
	t.Setenv("TMDB_READ_TOKEN", "fixture-home")
	communityClient := fixtureCommunity(200)
	oldTransport := provider.Transport
	provider.Transport = fixtureTMDBTransport(t)
	defer func() { provider.Transport = oldTransport }()
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	handler := newHandler(pool, []string{"http://localhost:5173"}, communityClient)
	type obj = map[string]any
	call := func(method, path, auth, body string, status int) obj {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if auth != "" {
			r.Header.Set("Authorization", "Bearer "+auth)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s got %d want %d: %s", method, path, w.Code, status, w.Body.String())
		}
		var value obj
		if strings.HasPrefix(strings.TrimSpace(w.Body.String()), "[") {
			var list []obj
			if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
				t.Fatal(err)
			}
			value = obj{"list": list}
		} else if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	register := func() string {
		body := fmt.Sprintf(`{"email":"%s@example.org","password":"secret-long-local-password","device":"test","name":"Test Viewer","acceptTerms":true}`, token())
		return call("POST", "/v1/register", "", body, 200)["access"].(string)
	}
	access := register()
	foreign := register()
	createProfile := func(name string, maxAge int) string {
		return call("POST", "/v1/profiles", access, fmt.Sprintf(`{"name":%q,"avatar":"orbit","maxAge":%d}`, name, maxAge), 200)["id"].(string)
	}
	profile := createProfile("Personal", 21)
	other := createProfile("Other", 21)
	restricted := createProfile("Restricted", 10)
	call("GET", "/v1/profiles/"+profile+"/home", "", "", 401)
	call("GET", "/v1/profiles/"+profile+"/home", foreign, "", 404)
	call("GET", "/v1/profiles/"+profile+"/home?language=bad", access, "", 400)
	call("GET", "/v1/profiles/"+profile+"/home?shelf=../bad", access, "", 400)
	call("GET", "/v1/profiles/"+profile+"/home?shelf=missing", access, "", 404)
	call("GET", "/v1/profiles/"+profile+"/home?page=0", access, "", 400)

	// Seed real profile state through the existing revisioned sync contract.
	sync := func(p string, changes string) {
		call("POST", "/v1/profiles/"+p+"/sync", access, `{"changes":`+changes+`}`, 200)
	}
	sync(profile, `[
{"key":"k0","kind":"progress","item":"tmdb:movie:300","base":0,"position":200,"duration":1000,"completed":false},
{"key":"k1","kind":"progress","item":"tmdb:tv:200:s1:e1","base":0,"position":900,"duration":1200,"completed":true},
{"key":"k2","kind":"watchlist","item":"tmdb:movie:300","base":0},
{"key":"k4","kind":"watchlist","item":"tmdb:tv:201","base":0},
{"key":"k5","kind":"watchlist","item":"tmdb:movie:301","base":0},
{"key":"k3","kind":"preferences","item":"home","base":0,"preferences":{"language":"en","audio":"en","subtitles":"off","autoplay":false,"hidden":[],"interfaceLanguage":"en","preferredGenres":["Science Fiction"],"preferredLanguages":["en"],"region":"US"}}
]`)
	sync(other, `[{"key":"o1","kind":"watchlist","item":"tmdb:movie:400","base":0}]`)

	home := call("GET", "/v1/profiles/"+profile+"/home?language=en&locale=en", access, "", 200)
	if home["hero"] == nil || len(home["featured"].([]any)) == 0 || len(home["shelves"].([]any)) == 0 {
		t.Fatalf("home missing content: %#v", home)
	}
	rawHome, _ := json.Marshal(home)
	for _, forbidden := range []string{"TMDB_READ_TOKEN", "fixture-home", "api.themoviedb.org", "Authorization"} {
		if strings.Contains(string(rawHome), forbidden) {
			t.Fatalf("home leaked provider boundary %q", forbidden)
		}
	}
	descriptors := map[string]bool{}
	for _, raw := range home["shelves"].([]any) {
		descriptor := raw.(map[string]any)
		descriptors[descriptor["id"].(string)] = true
	}
	for _, id := range []string{"continue-watching", "recommended-for-you", "next-episodes", "recent-episodes", "from-watchlist", "favorite-genres", "preferred-language", "trending-today", "hidden-gems", "quick-watches"} {
		if !descriptors[id] {
			t.Fatalf("missing shelf descriptor %s in %#v", id, descriptors)
		}
	}
	continueShelf := call("GET", "/v1/profiles/"+profile+"/home?shelf=continue-watching&language=en", access, "", 200)["shelf"].(map[string]any)
	continueItems := continueShelf["items"].([]any)
	if len(continueItems) != 1 || continueItems[0].(map[string]any)["Name"] != "Watch Film" {
		t.Fatalf("continue shelf: %#v", continueShelf)
	}
	progressMap := continueShelf["progress"].(map[string]any)["tmdb:movie:300"].(map[string]any)
	if progressMap["position"].(float64) != 200 || progressMap["duration"].(float64) != 1000 {
		t.Fatalf("continue progress checkpoint: %#v", progressMap)
	}
	recommendedShelf := call("GET", "/v1/profiles/"+profile+"/home?shelf=recommended-for-you", access, "", 200)["shelf"].(map[string]any)
	if len(recommendedShelf["items"].([]any)) == 0 || len(recommendedShelf["itemReasons"].(map[string]any)) == 0 {
		t.Fatalf("recommendations missing explanations: %#v", recommendedShelf)
	}
	nextShelf := call("GET", "/v1/profiles/"+profile+"/home?shelf=next-episodes", access, "", 200)["shelf"].(map[string]any)
	nextItems := nextShelf["items"].([]any)
	if len(nextItems) == 0 {
		t.Fatalf("next episode shelf empty: %#v", nextShelf)
	}
	nextItem := nextItems[0].(map[string]any)
	nextEpisode, ok := nextItem["NextEpisode"].(map[string]any)
	if !ok || nextEpisode["Season"].(float64) != 1 || nextEpisode["Number"].(float64) != 2 {
		t.Fatalf("next unreleased/watched episode not resolved: %#v", nextItem)
	}
	recentShelf := call("GET", "/v1/profiles/"+profile+"/home?shelf=recent-episodes", access, "", 200)["shelf"].(map[string]any)
	if len(recentShelf["items"].([]any)) == 0 {
		t.Fatalf("recent episode shelf empty: %#v", recentShelf)
	}
	watchlistShelf := call("GET", "/v1/profiles/"+profile+"/home?shelf=from-watchlist", access, "", 200)["shelf"].(map[string]any)
	watchlistNames := map[string]bool{}
	for _, raw := range watchlistShelf["items"].([]any) {
		watchlistNames[raw.(map[string]any)["Name"].(string)] = true
	}
	if !watchlistNames["Saved Unique"] {
		t.Fatalf("watchlist shelf: %#v", watchlistShelf)
	}
	// Adjacent shelves must not repeat the same title.
	trending := call("GET", "/v1/profiles/"+profile+"/home?shelf=trending-today", access, "", 200)["shelf"].(map[string]any)
	quick := call("GET", "/v1/profiles/"+profile+"/home?shelf=quick-watches", access, "", 200)["shelf"].(map[string]any)
	seen := map[string]bool{}
	for _, shelf := range []map[string]any{recommendedShelf, trending, quick} {
		for _, raw := range shelf["items"].([]any) {
			id := raw.(map[string]any)["id"].(string)
			if seen[id] {
				t.Fatalf("duplicate title across shelves: %s", id)
			}
			seen[id] = true
		}
	}
	recs := call("GET", "/v1/profiles/"+profile+"/recommendations?language=en", access, "", 200)
	if len(recs["items"].([]any)) == 0 {
		t.Fatalf("recommendations endpoint empty: %#v", recs)
	}
	if _, ok := recs["nextCursor"].(string); !ok && recs["nextCursor"] != nil {
		t.Fatalf("unexpected cursor type: %#v", recs["nextCursor"])
	}
	call("GET", "/v1/profiles/"+profile+"/recommendations?cursor=5", access, "", 200)
	call("GET", "/v1/profiles/"+profile+"/recommendations?cursor=bad", access, "", 400)
	for _, kind := range []string{"movie", "tv", "anime"} {
		call("GET", "/v1/profiles/"+profile+"/recommendations?language=en&kind="+kind, access, "", 200)
	}
	call("GET", "/v1/profiles/"+profile+"/recommendations?kind=invalid", access, "", 400)
	calendar := call("GET", "/v1/profiles/"+profile+"/calendar?from=2027-01-01&to=2027-03-01&language=en", access, "", 200)
	if calendar["from"] != "2027-01-01" || calendar["to"] != "2027-03-01" || calendar["events"] == nil {
		t.Fatalf("calendar response: %#v", calendar)
	}
	call("GET", "/v1/profiles/"+profile+"/calendar?from=2027-01-01&to=2027-03-01", foreign, "", 404)
	call("GET", "/v1/profiles/"+profile+"/calendar?from=bad", access, "", 400)
	call("GET", "/v1/profiles/"+profile+"/calendar?from=2027-03-01&to=2027-01-01", access, "", 400)
	call("GET", "/v1/profiles/"+profile+"/notifications?language=en", foreign, "", 404)
	call("PUT", "/v1/profiles/"+profile+"/notifications/preferences", access, `{"enabled":true,"newEpisodes":true,"upcomingMovies":true,"quietStart":8,"quietEnd":8,"utcOffsetMinutes":0}`, 400)
	call("PUT", "/v1/profiles/"+profile+"/notifications/preferences", access, `{"enabled":true,"newEpisodes":true,"upcomingMovies":false,"quietStart":22,"quietEnd":7,"utcOffsetMinutes":60}`, 200)
	prefs := call("GET", "/v1/profiles/"+profile+"/notifications/preferences", access, "", 200)
	if prefs["preferences"].(map[string]any)["quietStart"].(float64) != 22 {
		t.Fatalf("notification preferences: %#v", prefs)
	}
	var notificationID string
	if err := pool.QueryRow(ctx, `INSERT INTO notifications(profile_id,kind,item,media_id,release_date,payload)
VALUES($1::uuid,'new_episode','episode:tmdb:tv:200:s1:e1','tmdb:tv:200',current_date+1,'{"name":"Signal Show"}') RETURNING id::text`, profile).Scan(&notificationID); err != nil {
		t.Fatal(err)
	}
	inbox := call("GET", "/v1/profiles/"+profile+"/notifications?language=en", access, "", 200)
	if inbox["unread"].(float64) < 1 || len(inbox["notifications"].([]any)) == 0 {
		t.Fatalf("notification inbox: %#v", inbox)
	}
	call("POST", "/v1/profiles/"+profile+"/notifications/"+notificationID, access, `{"action":"read"}`, 200)
	call("POST", "/v1/profiles/"+profile+"/notifications/"+notificationID, foreign, `{"action":"read"}`, 404)
	call("POST", "/v1/profiles/"+profile+"/notifications/bad", access, `{"action":"read"}`, 400)
	call("POST", "/v1/profiles/"+profile+"/notifications/"+notificationID, access, `{"action":"unread"}`, 200)
	call("POST", "/v1/profiles/"+profile+"/notifications/"+notificationID, access, `{"action":"dismiss"}`, 200)
	if _, err := pool.Exec(ctx, `INSERT INTO notifications(profile_id,kind,item,media_id,release_date,payload)
VALUES($1::uuid,'upcoming_movie','movie:tmdb:movie:999','tmdb:movie:999',current_date+2,'{"name":"Upcoming Fixture"}')`, profile); err != nil {
		t.Fatal(err)
	}
	secondNotification := call("GET", "/v1/profiles/"+profile+"/notifications", access, "", 200)
	if secondNotification["unread"].(float64) < 1 {
		t.Fatalf("expected unread notification item: %#v", secondNotification)
	}
	call("POST", "/v1/profiles/"+profile+"/notifications/read-all", access, `{}`, 200)
	readAll := call("GET", "/v1/profiles/"+profile+"/notifications", access, "", 200)
	if readAll["unread"].(float64) != 0 {
		t.Fatalf("read-all did not clear unread count: %#v", readAll)
	}
	call("POST", "/v1/profiles/"+profile+"/discovery", access, `{"kind":"movie","feed":"filter","sort":"recommended","page":1,"language":"en"}`, 200)
	upcoming := call("GET", "/v1/profiles/"+profile+"/upcoming", access, "", 200)
	if len(upcoming["shelves"].([]any)) == 0 {
		t.Fatalf("upcoming endpoint empty: %#v", upcoming)
	}
	defs := call("GET", "/v1/profiles/"+profile+"/discover/collections?locale=fr", access, "", 200)
	if len(defs["collections"].([]any)) < 10 || len(defs["moods"].([]any)) < 14 {
		t.Fatalf("collections/moods incomplete: %#v", defs)
	}
	people := call("POST", "/v1/profiles/"+profile+"/people", access, `{"language":"en"}`, 200)
	if len(people["list"].([]obj)) < 2 {
		t.Fatalf("people endpoint: %#v", people)
	}
	call("POST", "/v1/profiles/"+restricted+"/people", access, `{}`, 403)
	// Feedback validation, persistence, reset and isolation.
	call("POST", "/v1/profiles/"+profile+"/recommendations/feedback", access, `{"item":"bad","signal":"like"}`, 400)
	call("POST", "/v1/profiles/"+profile+"/recommendations/feedback", access, `{"item":"tmdb:movie:300","signal":"love"}`, 400)
	firstFeedback := call("POST", "/v1/profiles/"+profile+"/recommendations/feedback", access, `{"item":"tmdb:movie:300","signal":"like"}`, 200)
	call("POST", "/v1/profiles/"+profile+"/recommendations/feedback", access, `{"item":"tmdb:movie:300","signal":"like"}`, 200)
	feedback := call("GET", "/v1/profiles/"+profile+"/recommendations/feedback", access, "", 200)
	if feedback["feedback"].(map[string]any)["tmdb:movie:300"] != "like" {
		t.Fatalf("feedback not persisted: %#v", feedback)
	}
	otherFeedback := call("GET", "/v1/profiles/"+other+"/recommendations/feedback", access, "", 200)
	if len(otherFeedback["feedback"].(map[string]any)) != 0 {
		t.Fatalf("feedback leaked across profiles: %#v", otherFeedback)
	}
	_ = firstFeedback
	call("POST", "/v1/profiles/"+profile+"/recommendations/feedback", access, `{"reset":true}`, 200)
	afterReset := call("GET", "/v1/profiles/"+profile+"/recommendations/feedback", access, "", 200)
	if len(afterReset["feedback"].(map[string]any)) != 0 {
		t.Fatalf("reset did not clear feedback: %#v", afterReset)
	}
	// Verified franchise collections expose release-ordered metadata and Kids filtering.
	franchise := call("GET", "/v1/profiles/"+profile+"/franchise/55?language=en", access, "", 200)
	if franchise["name"] != "Test Collection" || franchise["order"] != "release" {
		t.Fatalf("franchise metadata: %#v", franchise)
	}
	parts := franchise["parts"].([]any)
	if len(parts) != 2 || parts[0].(map[string]any)["Name"] != "Saved Unique" || parts[1].(map[string]any)["Name"] != "Watch Film" {
		t.Fatalf("franchise release order: %#v", parts)
	}
	call("GET", "/v1/profiles/"+profile+"/franchise/55", foreign, "", 404)
	call("GET", "/v1/public/franchise/55?language=en", "", "", 200)
	call("GET", "/v1/public/franchise/bad", "", "", 400)
	detail := call("POST", "/v1/profiles/"+profile+"/discovery", access, `{"kind":"movie","feed":"details","id":300,"page":1,"language":"en"}`, 200)
	if detail["Items"].([]any)[0].(map[string]any)["Collection"] == nil {
		t.Fatalf("collection metadata missing from details: %#v", detail)
	}
	// Movirune Nights: criteria, strict runtime, reroll exclusion, relax-time permission and Kids/family policy.
	call("POST", "/v1/profiles/"+profile+"/nights", "", `{"mood":"feel-good"}`, 401)
	call("POST", "/v1/profiles/"+profile+"/nights", foreign, `{"mood":"feel-good"}`, 404)
	for _, badBody := range []string{`{"mood":"no-such-mood"}`, `{"context":"party"}`, `{"maxRuntime":20}`, `{"limit":9}`, `{"exclude":["bad-id"]}`, `{"unknown":true}`} {
		call("POST", "/v1/profiles/"+profile+"/nights", access, badBody, 400)
	}
	nights := call("POST", "/v1/profiles/"+profile+"/nights?language=en&locale=en", access, `{"mood":"feel-good","genre":35,"originalLanguage":"en","maxRuntime":120,"context":"alone","limit":3}`, 200)
	suggestions := nights["suggestions"].([]any)
	if len(suggestions) == 0 {
		t.Fatalf("nights returned no suggestions: %#v", nights)
	}
	firstNight := suggestions[0].(map[string]any)
	if runtimeValue, ok := firstNight["Runtime"].(float64); !ok || runtimeValue <= 0 || runtimeValue > 120 {
		t.Fatalf("night suggestion runtime missing or over window: %#v", firstNight)
	}
	if firstNight["Language"] != "en" {
		t.Fatalf("night language filter ignored: %#v", firstNight)
	}
	genresFound := false
	for _, genre := range firstNight["Genres"].([]any) {
		if genre == "Comedy" {
			genresFound = true
		}
	}
	if !genresFound {
		t.Fatalf("night genre filter ignored: %#v", firstNight)
	}
	if len(nights["reasons"].(map[string]any)) == 0 {
		t.Fatalf("night reasons missing: %#v", nights)
	}
	firstID := firstNight["id"].(string)
	reroll := call("POST", "/v1/profiles/"+profile+"/nights?language=en", access, `{"mood":"feel-good","genre":35,"originalLanguage":"en","maxRuntime":120,"context":"alone","limit":3,"exclude":["`+firstID+`"]}`, 200)
	for _, raw := range reroll["suggestions"].([]any) {
		if raw.(map[string]any)["id"] == firstID {
			t.Fatalf("reroll returned excluded title %s", firstID)
		}
	}
	strict := call("POST", "/v1/profiles/"+profile+"/nights?language=en", access, `{"maxRuntime":30,"context":"alone","limit":3}`, 200)
	if len(strict["suggestions"].([]any)) != 0 || strict["relaxed"] != false {
		t.Fatalf("strict runtime should not accept unknown/over-window titles: %#v", strict)
	}
	relaxed := call("POST", "/v1/profiles/"+profile+"/nights?language=en", access, `{"maxRuntime":30,"context":"alone","limit":3,"allowRelaxTime":true}`, 200)
	if len(relaxed["suggestions"].([]any)) == 0 || relaxed["relaxed"] != true || relaxed["relaxedReason"] != "time" {
		t.Fatalf("explicit relax-time permission failed: %#v", relaxed)
	}
	family := call("POST", "/v1/profiles/"+restricted+"/nights?language=en", access, `{"context":"family","limit":2}`, 200)
	if len(family["suggestions"].([]any)) == 0 {
		t.Fatalf("family night suggestions empty: %#v", family)
	}
	// Disabling the provider blocks personalization surfaces.
	call("POST", "/v1/profiles/"+profile+"/providers", access, `{"provider":"tmdb","enabled":false}`, 200)
	call("GET", "/v1/profiles/"+profile+"/home", access, "", 403)
}
