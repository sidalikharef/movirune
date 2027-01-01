package httpapi

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type fixtureTransport func(*http.Request) (*http.Response, error)

func (f fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestDiscovery(t *testing.T) {
	calls := 0
	client := *provider
	body := `{"results":[{"id":7,"title":"Moon","poster_path":"https://invalid"},{"id":7,"title":"Moon"},{"id":8,"adult":true,"title":"Excluded"}],"total_pages":3}`
	status := 200
	client.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "api.themoviedb.org" || r.Header.Get("Authorization") != "Bearer fixture" || strings.Contains(r.URL.String(), "fixture") {
			t.Fatal("provider auth boundary")
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Location": {"http://127.0.0.1"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	c := catalogue{token: "fixture", client: &client}
	run := func(q lookup) (resultPage, error) {
		path, err := q.path()
		if err != nil {
			return resultPage{}, err
		}
		return c.fetch(context.Background(), path, q)
	}
	q := lookup{Kind: "movie", Page: 1, Feed: "filter", Genre: 12, Language: "en", OriginalLanguage: "fr", Year: 2020}
	if path, _ := q.path(); path != "discover/movie?language=en&page=1&primary_release_year=2020&with_genres=12&with_original_language=fr" {
		t.Fatal(path)
	}
	for range 2 {
		p, err := run(q)
		if err != nil || len(p.Items) != 1 || p.Items[0].ID != "tmdb:movie:7" || p.Items[0].Poster != "" || !p.More {
			t.Fatal("normalization")
		}
	}
	if calls != 1 {
		t.Fatal("cache")
	}
	q = lookup{Kind: "tv", Feed: "details", ID: 9, Page: 1, Language: "fr"}
	body = `{"id":9,"name":"Rain","episode_run_time":[42],"credits":{"cast":[{"name":"Sky","character":"Pilot","profile_path":"/person.jpg"}],"crew":[{"name":"Lee","job":"Director"}]},"seasons":[{"season_number":1,"name":"Season 1","poster_path":"/season.jpg","episode_count":8,"air_date":"2024-01-01"}],"images":{"logos":[{"file_path":"/logo.png","iso_639_1":"en"}]},"videos":{"results":[{"site":"Vimeo","key":"x","name":"Bad","type":"Trailer"},{"site":"YouTube","key":"zzzzzzzz","name":"Teaser","type":"Teaser","iso_639_1":"en"},{"site":"YouTube","key":"abc12345","name":"Trailer","type":"Trailer","iso_639_1":"fr","official":true}]},"recommendations":{"results":[{"id":10,"name":"Snow"}]}}`
	p, err := run(q)
	if err != nil || p.Items[0].Runtime != 42 || len(p.Items[0].Cast) != 1 || p.Items[0].Cast[0].Name != "Sky" || p.Items[0].Cast[0].Role != "Pilot" || p.Items[0].Cast[0].Profile != "/person.jpg" || p.Items[0].Logo != "/logo.png" || len(p.Items[0].Trailers) != 2 || p.Items[0].Trailers[0].Key != "abc12345" || p.Items[0].Trailers[0].Language != "fr" || !p.Items[0].Trailers[0].Official || p.Items[0].Related[0].ID != "tmdb:tv:10" || p.Items[0].Seasons[0].Poster != "/season.jpg" || p.Items[0].Seasons[0].EpisodeCount != 8 {
		t.Fatal("details")
	}
	n := 1
	q.Season = &n
	body = `{"episodes":[{"id":12,"season_number":1,"episode_number":2,"name":"Dawn","overview":"A start","still_path":"/ep.jpg","air_date":"2024-01-01","vote_average":8.5}]}`
	p, err = run(q)
	if err != nil || p.Items[0].Episodes[0].Number != 2 || p.Items[0].Episodes[0].Still != "/ep.jpg" || p.Items[0].Episodes[0].Date != "2024-01-01" || p.Items[0].Episodes[0].Rating != 8.5 {
		t.Fatal("episodes")
	}
	q = lookup{Feed: "search", Kind: "tv", Query: "sky & rain", Page: 1}
	status = 302
	if _, err = run(q); err != unavailable || calls != 4 {
		t.Fatal("redirect")
	}
	status = 200
	body = strings.Repeat(" ", 1<<20+1)
	if _, err = run(q); err != unavailable {
		t.Fatal("response limit")
	}
	for _, v := range []lookup{{Feed: "popular", Page: 1, Kind: "../"}, {Kind: "tv", Page: 501, Feed: "trending"}, {Kind: "movie", Page: 1, Feed: "filter", Language: "/en"}} {
		if _, err = v.path(); err == nil {
			t.Fatal("unsafe input")
		}
	}
}

func TestLookupPaths(t *testing.T) {
	q := lookup{Kind: "tv", Feed: "search", Query: "sport", Page: 1}
	path, err := q.path()
	if err != nil {
		t.Fatal(err)
	}
	if path != "search/tv?page=1&query=sport" {
		t.Fatal(path)
	}
}

func TestLogoLanguagePreference(t *testing.T) {
	logos := []image{
		{Path: "/fallback.png", Lang: nil},
		{Path: "/english.png", Lang: ptrString("en")},
		{Path: "/original.png", Lang: ptrString("ja")},
		{Path: "/selected.png", Lang: ptrString("fr")},
	}
	if got := pickLogo(logos, "fr", "ja"); got != "/selected.png" {
		t.Fatalf("selected language logo: %s", got)
	}
	if got := pickLogo(logos, "de", "ja"); got != "/original.png" {
		t.Fatalf("original language fallback: %s", got)
	}
	if got := pickLogo(logos[:2], "", "ja"); got != "/english.png" {
		t.Fatalf("english fallback: %s", got)
	}
	if got := pickLogo(logos[:1], "", "ja"); got != "/fallback.png" {
		t.Fatalf("first usable fallback: %s", got)
	}
}

func ptrString(value string) *string { return &value }

func TestPersonDetails(t *testing.T) {
	client := *provider
	client.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		body := `{"id":9,"name":"Sky","biography":"Actor","birthday":"1970-01-01","place_of_birth":"Paris","known_for_department":"Acting","profile_path":"/person.jpg","combined_credits":{"cast":[{"id":7,"title":"Moon","release_date":"2020-01-01","poster_path":"/poster.jpg","media_type":"movie","character":"Pilot","popularity":3}],"crew":[{"id":10,"name":"Snow","first_air_date":"2021-01-01","media_type":"tv","job":"Director","popularity":2}]}}`
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	c := catalogue{token: "fixture", client: &client}
	person, err := c.fetchPerson(context.Background(), 9)
	if err != nil || person.Name != "Sky" || person.Profile != "/person.jpg" || len(person.Credits) != 2 || person.Credits[0].ID != "tmdb:movie:7" || person.Credits[1].ID != "tmdb:tv:10" {
		t.Fatalf("person: %#v %v", person, err)
	}
}

func TestSearchDoesNotFilterByMetadataLanguage(t *testing.T) {
	for _, q := range []lookup{
		{Kind: "tv", Feed: "search", Query: "Solo Leveling", Language: "en", Page: 1},
		{Kind: "movie", Feed: "search", Query: "Solo Leveling", Language: "fr", Page: 1},
	} {
		path, err := q.path()
		if err != nil || !strings.Contains(path, "language="+q.Language) || strings.Contains(path, "with_original_language") {
			t.Fatalf("search path incorrectly couples metadata language and original language: %q %v", path, err)
		}
	}
}

func TestRecommendedAndAscendingSortPaths(t *testing.T) {
	recommended, err := (lookup{Kind: "movie", Feed: "filter", Sort: "recommended", Page: 1, Language: "en"}).path()
	if err != nil || !strings.Contains(recommended, "sort_by=popularity.desc") {
		t.Fatalf("recommended sort should use bounded popularity request: %q %v", recommended, err)
	}
	oldestMovie, err := (lookup{Kind: "movie", Feed: "filter", Sort: "primary_release_date.asc", Page: 1, Language: "en"}).path()
	if err != nil || !strings.Contains(oldestMovie, "sort_by=primary_release_date.asc") {
		t.Fatalf("movie oldest sort: %q %v", oldestMovie, err)
	}
	oldestTV, err := (lookup{Kind: "tv", Feed: "filter", Sort: "first_air_date.asc", Page: 1, Language: "en"}).path()
	if err != nil || !strings.Contains(oldestTV, "sort_by=first_air_date.asc") {
		t.Fatalf("tv oldest sort: %q %v", oldestTV, err)
	}
	if _, err := (lookup{Kind: "movie", Feed: "filter", Sort: "title.asc", Page: 1, Language: "en"}).path(); err == nil {
		t.Fatal("unsupported provider sort must be rejected")
	}
}
