package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestSearchLanguageIsMetadataNotOriginalFilter(t *testing.T) {
	client := *provider
	client.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Query().Get("language") != "en" || r.URL.Query().Get("query") != "Solo Leveling" || r.URL.Query().Has("with_original_language") {
			t.Fatalf("unexpected upstream query: %s", r.URL.String())
		}
		body := `{"results":[{"id":247376,"name":"THE LEVELING OF SOLO LEVELING","original_language":"en"},{"id":127532,"name":"Solo Leveling","original_name":"俺だけレベルアップな件","original_language":"ja","genre_ids":[16]}],"total_pages":1}`
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	c := catalogue{token: "fixture", client: &client}
	q := lookup{Kind: "tv", Feed: "search", Query: "Solo Leveling", Language: "en", Page: 1}
	path, err := q.path()
	if err != nil {
		t.Fatal(err)
	}
	page, err := c.fetch(context.Background(), path, q)
	if err != nil || len(page.Items) != 2 {
		t.Fatalf("search filtered metadata language results: %#v %v", page, err)
	}
	found := false
	for _, item := range page.Items {
		if item.Name == "Solo Leveling" && item.Anime && item.OriginalTitle == "俺だけレベルアップな件" {
			found = true
		}
	}
	if !found {
		t.Fatalf("anime result lost: %#v", page.Items)
	}
}

func TestEpisodeJSONUsesClientSeasonEpisodeContract(t *testing.T) {
	b, err := json.Marshal(part{ID: 12, Name: "Dawn", Season: 1, Number: 2, Still: "/ep.jpg", Date: "2024-01-01", Runtime: 42})
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if json.Unmarshal(b, &got) != nil {
		t.Fatal("invalid json")
	}
	for _, key := range []string{"ID", "Name", "Season", "Number", "Still", "Date", "Runtime"} {
		if _, ok := got[key]; !ok {
			t.Fatalf("missing %s in %s", key, b)
		}
	}
	if got["Season"] != float64(1) || got["Number"] != float64(2) {
		t.Fatalf("wrong episode identifiers: %s", b)
	}
}
