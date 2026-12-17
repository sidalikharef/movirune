package httpapi

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

const approvedURL = "https://catalog.example/manifest.json"
const sampleManifest = `{"id":"org.example","name":"Example","version":"1.0.0","types":["movie"],"resources":["catalog",{"name":"meta"},"stream","subtitles"],"catalogs":[{"type":"movie","id":"films"}]}`

func fixtureCommunity(status int) *community {
	c := newCommunity([]string{approvedURL})
	c.client.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		body := sampleManifest
		if r.URL.Path == "/catalog/movie/films.json" {
			body = `{"metas":[{"id":"tt1","type":"movie","name":"Sample","url":"private"}]}`
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}, "Location": {"http://localhost/"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	return c
}
func TestCommunityBoundary(t *testing.T) {
	for _, badURL := range []string{"https://localhost/manifest.json", "https://127.0.0.1/manifest.json", "https://user@catalog.example/manifest.json", approvedURL + "?secret=x", approvedURL + "#token", "http://catalog.example/manifest.json", "https://catalog.example/private/manifest.json"} {
		if approved(badURL, []string{badURL}) {
			t.Fatal("unsafe origin")
		}
	}
	if approved(approvedURL, nil) {
		t.Fatal("default allow")
	}
	if _, err := fixtureCommunity(302).fetch(t.Context(), approvedURL); err == nil {
		t.Fatal("redirect")
	}
	for _, bad := range []string{"{}", sampleManifest + strings.Repeat(" ", 256<<10), strings.Replace(sampleManifest, "stream", "script", 1), strings.Replace(sampleManifest, "films", "../", 1), strings.Replace(sampleManifest, "1.0.0", "latest", 1)} {
		if _, err := parseManifest([]byte(bad)); err == nil {
			t.Fatal("unsafe declaration")
		}
	}
	for _, bad := range []string{"http://example.com/v.mp4", "https://localhost/v.mp4", "https://127.0.0.1/v.mp4", "https://169.254.169.254/v.mp4", "https://10.0.0.1/v.mp4", "https://192.168.1.2/v.mp4", "https://user@example.com/v.mp4", "https://example.com:8080/v.mp4", "ftp://example.com/v.mp4", "https://example.internal/v.mp4"} {
		if safeMediaURL(bad) {
			t.Fatal("unsafe media url")
		}
	}
}
