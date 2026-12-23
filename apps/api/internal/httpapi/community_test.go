package httpapi

import (
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

const approvedURL = "https://catalog.example/manifest.json"
const sampleManifest = `{"id":"org.example","name":"Example","version":"1.0.0","types":["movie"],"resources":["catalog",{"name":"meta"},"stream","subtitles"],"catalogs":[{"type":"movie","id":"films"}]}`

type failingTransport struct{}

func (failingTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("provider network access must not be used for reviewed installation")
}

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
	for _, badURL := range []string{"https://localhost/manifest.json", "https://127.0.0.1/manifest.json", "https://user@catalog.example/manifest.json", approvedURL + "?secret=x", approvedURL + "#token", "http://catalog.example/manifest.json"} {
		if approved(badURL, []string{badURL}) {
			t.Fatal("unsafe origin")
		}
	}
	if !approved(approvedURL, nil) {
		t.Fatal("public HTTPS manifest URL should be accepted without central allowlist")
	}
	if !approved("https://catalog.example/configured/path/manifest.json", nil) {
		t.Fatal("nested Stremio manifests are rejected")
	}
	if accepted, err := parseManifest([]byte(strings.Replace(sampleManifest, "stream", "script", 1))); err != nil || !slices.Contains(accepted.UnsupportedResources, "script") {
		t.Fatalf("unknown optional resource rejected: %#v %v", accepted, err)
	}
	if _, err := fixtureCommunity(302).fetch(t.Context(), approvedURL); err == nil {
		t.Fatal("redirect")
	}
	for _, bad := range []string{"{}", sampleManifest + strings.Repeat(" ", 256<<10), strings.Replace(sampleManifest, "catalog", "bad/name", 1), strings.Replace(sampleManifest, "films", "../", 1), strings.Replace(sampleManifest, "1.0.0", "latest", 1)} {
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

func TestManifestV2Declarations(t *testing.T) {
	manifest := `{"id":"org.example","name":"Example","version":"1.0.0","manifestVersion":2,"author":"Example author","homepage":"https://catalog.example/provider","types":["movie"],"resources":["catalog"],"catalogs":[{"type":"movie","id":"films"}],"permissions":["metadata.read","catalog.read"],"platforms":["linux","web"],"configSchema":[{"key":"api_url","label":"API URL","type":"url","required":true},{"key":"region","label":"Region","type":"select","options":["eu","us"]},{"key":"token","label":"Token","type":"secret","secret":true}]}`
	m, err := parseManifest([]byte(manifest))
	if err != nil || m.ManifestVersion != 2 || m.Author != "Example author" || len(m.Permissions) != 2 || len(m.Platforms) != 2 || len(m.ConfigSchema) != 3 || m.ConfigSchema[2].Type != "secret" {
		t.Fatalf("valid v2 manifest rejected: %#v %v", m, err)
	}
	for _, bad := range []string{
		strings.Replace(manifest, `"https://catalog.example/provider"`, `"http://catalog.example/provider"`, 1),
		strings.Replace(manifest, `"https://catalog.example/provider"`, `"https://127.0.0.1/provider"`, 1),
		strings.Replace(manifest, `"linux"`, `"unknown"`, 1),
		strings.Replace(manifest, `"metadata.read"`, `"filesystem.write"`, 1),
		strings.Replace(manifest, `"url"`, `"script"`, 1),
		strings.Replace(manifest, `"manifestVersion":2`, `"manifestVersion":3`, 1),
		strings.Replace(manifest, `"key":"region"`, `"key":"api_url"`, 1),
		strings.Replace(manifest, `"options":["eu","us"]`, `"options":[""]`, 1),
	} {
		if _, err := parseManifest([]byte(bad)); err == nil {
			t.Fatalf("invalid v2 manifest accepted: %s", bad)
		}
	}
}

func TestStremioManifestCompatibility(t *testing.T) {
	manifest := `{"id":"org.example.stremio","version":"2.1.0","name":"Stremio Compatible","description":"test","types":["movie","series"],"idPrefixes":["tt"],"resources":["catalog","meta","stream","subtitles","addon_catalog",{"name":"stream","types":["movie"],"idPrefixes":["tt"]},"optional_x"],"catalogs":[{"type":"movie","id":"top","name":"Top","extra":[{"name":"search","isRequired":false},{"name":"skip","isRequired":false}]}],"addonCatalogs":[{"type":"all","id":"official","name":"Official"}],"config":[{"key":"token","type":"password","title":"Token"},{"key":"mode","type":"enum","title":"Mode","options":["a","b"]}]}`
	m, err := parseManifest([]byte(manifest))
	if err != nil {
		t.Fatalf("compatible manifest rejected: %v", err)
	}
	if !slices.Contains(m.Resources, "addon_catalog") || !slices.Contains(m.UnsupportedResources, "optional_x") || len(m.IDPrefixes) != 1 || len(m.AddonCatalogs) != 1 || len(m.Catalogs[0].Extra) != 2 || len(m.ConfigSchema) != 2 || m.ConfigSchema[0].Type != "secret" || m.ConfigSchema[1].Type != "select" || len(m.ResourceSpecs) < 6 {
		t.Fatalf("stremio declarations lost: %#v", m)
	}
}

func TestReviewedManifestNormalization(t *testing.T) {
	reviewed := `{"id":"org.example","name":"Reviewed Example","version":"1.0.0","manifestVersion":1,"author":"","types":["movie"],"resources":["catalog","meta","stream"],"resourceSpecs":[{"name":"catalog"},{"name":"meta"},{"name":"stream","types":["movie"],"idPrefixes":["tt"]}],"catalogs":[{"type":"movie","id":"films","name":""}],"permissions":[],"platforms":[],"configSchema":[{"key":"region","label":"Region","type":"select","required":true,"options":["eu","us"]}],"needsConfig":false}`
	m, err := parseManifest([]byte(reviewed))
	if err != nil {
		t.Fatalf("reviewed manifest rejected: %v", err)
	}
	if len(m.ResourceSpecs) != 3 || !slices.Contains(m.ResourceSpecs[2].IDPrefixes, "tt") || !m.NeedsConfig {
		t.Fatalf("reviewed manifest declarations were lost: %#v", m)
	}
}
