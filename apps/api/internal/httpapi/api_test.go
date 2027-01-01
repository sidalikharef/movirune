package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"testing"
)

func TestHash(t *testing.T) {
	v := derive("secret", random(16))
	if !matches("secret", v) || matches("other", v) || matches("x", "") || !strings.HasPrefix(v, "$argon2id$") {
		t.Fatal("invalid password verification")
	}
}
func TestLimits(t *testing.T) {
	a := api{}
	if !a.allow("one", 1) || a.allow("one", 1) || !a.allow("two", 1) {
		t.Fatal("limiter")
	}
	if _, err := (mutation{Kind: "progress", Item: "movie", Key: "key", Position: 61, Duration: 60}).value(); err == nil {
		t.Fatal("invalid progress")
	}
}
func TestIntegration(t *testing.T) {
	t.Setenv("TMDB_READ_TOKEN", "")
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	for range 2 {
		if err = db.Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	communityClient := fixtureCommunity(200)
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
		if w.Code != status || w.Header().Get("X-Request-ID") == "" || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s got %d want %d", method, path, w.Code, status)
		}
		var v obj
		if strings.HasPrefix(w.Body.String(), "[") {
			v = obj{}
			var list []obj
			if err = json.Unmarshal(w.Body.Bytes(), &list); err != nil {
				t.Fatal(err)
			}
			v["list"] = list
		} else if err = json.Unmarshal(w.Body.Bytes(), &v); err != nil {
			t.Fatal(err)
		}
		if status != 200 && strings.Contains(w.Body.String(), "secret") {
			t.Fatal("reflected secret")
		}
		return v
	}
	call("GET", "/healthz", "", "", 200)
	call("GET", "/readyz", "", "", 200)
	call("GET", "/v1/me", "", "", 401)
	call("POST", "/v1/login", "", strings.Repeat(" ", 66000)+"{}", 400)
	call("POST", "/v1/register", "", `{"email":"bad","password":"secret"}`, 400)
	call("POST", "/v1/register", "", `{"email":"missing-terms@example.org","password":"secret-long-local-password","name":"Viewer"}`, 400)
	call("POST", "/v1/register", "", `{"email":"missing-name@example.org","password":"secret-long-local-password","acceptTerms":true}`, 400)
	for _, origin := range []string{"http://localhost:5173", "https://elsewhere.invalid"} {
		r := httptest.NewRequest("OPTIONS", "/v1/me", nil)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if (origin == "http://localhost:5173") != (w.Code == 204) {
			t.Fatal("origin check")
		}
	}
	credentials := func() string {
		return fmt.Sprintf(`{"email":"%s@example.org","password":"secret-long-local-password","device":"test","name":"Test Viewer","acceptTerms":true}`, token())
	}
	body := credentials()
	one := call("POST", "/v1/register", "", body, 200)
	access := one["access"].(string)
	me := call("GET", "/v1/me", access, "", 200)
	call("POST", "/v1/register", "", body, 409)
	call("POST", "/v1/login", "", strings.Replace(body, "secret", "wrong", 1), 401)
	second := call("POST", "/v1/login", "", body, 200)["access"].(string)
	foreign := call("POST", "/v1/register", "", credentials(), 200)["access"].(string)
	if len(call("GET", "/v1/sessions", access, "", 200)["list"].([]obj)) != 2 {
		t.Fatal("session count")
	}
	call("DELETE", "/v1/sessions/"+me["session"].(string), foreign, "", 404)
	base := "/v1/profiles"
	makeProfile := func(data string) string { return base + "/" + call("POST", base, access, data, 200)["id"].(string) }
	profile := makeProfile(`{"name":"A","avatar":"cat","maxAge":16,"pin":"7458"}`)
	other := makeProfile(`{"name":"B","avatar":"cat"}`)
	call("GET", profile+"/watchlist", access, "", 403)
	call("POST", profile+"/unlock", foreign, `{"pin":"7458"}`, 404)
	call("POST", profile+"/unlock", access, `{"pin":"9999"}`, 401)
	call("POST", profile+"/unlock", access, `{"pin":"7458"}`, 200)
	call("GET", profile+"/sync", second, "", 403)
	discovery := profile + "/discovery"
	query := `{"kind":"movie","feed":"popular","page":1}`
	call("POST", discovery, foreign, query, 404)
	call("POST", discovery, second, query, 403)
	call("POST", discovery, access, query, 503)
	addon := profile + "/addons/tvmaze"
	communityPath := profile + "/community"
	getList := `{"action":"list"}`
	call("POST", communityPath, foreign, getList, 404)
	call("POST", communityPath, second, getList, 403)
	call("POST", communityPath, access, `{"action":"preview","url":"https://localhost/manifest.json"}`, 422)
	call("POST", communityPath, access, `{"action":"preview","url":"https://catalog.example/manifest.json"}`, 200)
	call("POST", communityPath, access, `{"action":"install","url":"https://catalog.example/manifest.json","id":"org.example"}`, 200)
	shared := call("POST", other+"/community", access, getList, 200)["list"].([]obj)
	if len(shared) != 1 || shared[0]["enabled"] != false {
		t.Fatal("account add-on not shared disabled with other profile")
	}
	for _, action := range []string{"enable", "disable", "enable", "refresh", "remove"} {
		call("POST", communityPath, access, `{"action":"`+action+`","id":"org.example"}`, 200)
		status := 400
		if action == "enable" {
			status = 200
		} else if action == "remove" {
			status = 404
		}
		result := call("POST", communityPath, access, `{"action":"catalog","id":"org.example","type":"movie","catalog":"films"}`, status)
		if status == 200 && len(result["list"].([]obj)[0]) != 3 {
			t.Fatal("unexpected fields")
		}
		entries := call("POST", communityPath, access, getList, 200)["list"].([]obj)
		if action == "remove" {
			if len(entries) != 0 {
				t.Fatal("remove")
			}
		} else if len(entries) != 1 || entries[0]["enabled"] != (action == "enable") {
			t.Fatal(action)
		}
	}
	call("POST", communityPath, access, `{"action":"install","url":"https://catalog.example/manifest.json","id":"org.example"}`, 200)
	call("POST", communityPath, access, `{"action":"enable","id":"org.example"}`, 200)
	if entries := call("POST", other+"/community", access, getList, 200)["list"].([]obj); len(entries) != 1 || entries[0]["enabled"] != false {
		t.Fatal("enable leaked across profiles")
	}
	call("POST", other+"/community", access, `{"action":"enable","id":"org.example"}`, 200)
	if entries := call("POST", communityPath, access, getList, 200)["list"].([]obj); len(entries) != 1 || entries[0]["enabled"] != true {
		t.Fatal("profile A enable lost")
	}
	call("POST", other+"/community", access, `{"action":"disable","id":"org.example"}`, 200)
	if entries := call("POST", communityPath, access, getList, 200)["list"].([]obj); len(entries) != 1 || entries[0]["enabled"] != true {
		t.Fatal("profile B disable affected profile A")
	}
	call("POST", communityPath, access, `{"action":"remove","id":"org.example"}`, 200)
	if entries := call("POST", other+"/community", access, getList, 200)["list"].([]obj); len(entries) != 0 {
		t.Fatal("account uninstall did not remove shared add-on")
	}
	// Native preview is client-side; install must persist the reviewed manifest without a second server-side provider fetch.
	communityClient.client.Transport = failingTransport{}
	reviewedManifest := `{"id":"org.example","name":"Reviewed Example","version":"1.0.0","manifestVersion":1,"author":"","types":["movie"],"resources":["catalog","meta","stream"],"resourceSpecs":[{"name":"catalog"},{"name":"meta"},{"name":"stream","types":["movie"],"idPrefixes":["tt"]}],"catalogs":[{"type":"movie","id":"films","name":""}],"permissions":[],"platforms":[],"configSchema":[],"needsConfig":false}`
	call("POST", communityPath, access, `{"action":"install","url":"https://localhost/manifest.json","id":"org.example","manifest":`+reviewedManifest+`}`, 422)
	call("POST", communityPath, access, `{"action":"install","url":"https://catalog.example/manifest.json","id":"org.other","manifest":`+reviewedManifest+`}`, 409)
	installed := call("POST", communityPath, access, `{"action":"install","url":"https://catalog.example/manifest.json","id":"org.example","manifest":`+reviewedManifest+`}`, 200)
	if installed["name"] != "Reviewed Example" {
		t.Fatal("reviewed manifest not persisted")
	}
	entries := call("POST", other+"/community", access, getList, 200)["list"].([]obj)
	if len(entries) != 1 || entries[0]["enabled"] != false {
		t.Fatal("reviewed manifest installation was not account-wide")
	}
	stored := entries[0]["manifest"].(obj)
	if specs, ok := stored["resourceSpecs"].([]any); !ok || len(specs) != 3 {
		t.Fatal("reviewed manifest resource declarations lost")
	}
	call("POST", communityPath, access, `{"action":"remove","id":"org.example"}`, 200)
	call("PUT", addon, foreign, `{"enabled":true}`, 404)
	call("PUT", addon, second, `{"enabled":true}`, 403)
	call("PUT", addon, access, `{"enabled":true,"url":"http://localhost"}`, 400)
	call("POST", addon+"/search", access, `{"query":"example"}`, 403)
	call("PUT", addon, access, `{"enabled":true}`, 200)
	if call("GET", addon, access, "", 200)["enabled"] != true || call("GET", other+"/addons/tvmaze", access, "", 200)["installed"] != false {
		t.Fatal("installation isolation")
	}
	call("PUT", addon, access, `{"enabled":false}`, 200)
	call("POST", addon+"/search", access, `{"query":"example"}`, 403)
	call("DELETE", addon, access, "", 200)
	call("PUT", profile, foreign, `{"name":"X","avatar":"x"}`, 404)
	call("DELETE", profile, foreign, "", 404)
	call("GET", profile+"/history", foreign, "", 404)
	watch := `{"changes":[{"key":"a","kind":"watchlist","item":"movie","base":0}]}`
	call("POST", profile+"/sync", foreign, watch, 404)
	write := func(data string, status int) obj { return call("POST", profile+"/sync", access, data, status) }
	write(watch, 200)
	write(watch, 200)
	write(strings.Replace(watch, "movie", "other", 1), 409)
	write(`{"changes":[{"key":"b","kind":"progress","item":"s1e1","series":"s","position":11,"duration":50},{"key":"c","kind":"preferences","item":"home","preferences":{"language":"en","audio":"fr","subtitles":"off","autoplay":true,"hidden":[],"sourceSort":"name","interfaceLanguage":"fr"}}]}`, 200)
	read := func(path string, count int) obj {
		t.Helper()
		v := call("GET", path, access, "", 200)
		if len(v["entries"].([]any)) != count {
			t.Fatalf("%s expected %d entries", path, count)
		}
		return v
	}
	read(other+"/sync", 0)
	read(profile+"/sync?after=1", 2)
	read(profile+"/continue", 1)
	read(profile+"/watchlist", 1)
	read(profile+"/preferences", 1)
	write(`{"changes":[{"key":"d","kind":"progress","item":"s1e1","position":50,"duration":50,"base":2}]}`, 200)
	write(`{"changes":[{"key":"z","kind":"watchlist","item":"rollback"},{"key":"late","kind":"progress","item":"s1e1","position":10,"duration":50,"base":2}]}`, 409)
	read(profile+"/watchlist", 1)
	read(profile+"/continue", 0)
	read(profile+"/history", 1)
	write(`{"changes":[{"key":"e","kind":"progress","item":"s1e1","delete":true,"base":4},{"key":"f","kind":"watchlist","item":"movie","delete":true,"base":1}]}`, 200)
	read(profile+"/history", 0)
	read(profile+"/watchlist", 0)
	if read(profile+"/sync?after=4", 2)["entries"].([]any)[0].(obj)["value"] != nil {
		t.Fatal("missing tombstone")
	}
	for i := range 51 {
		write(fmt.Sprintf(`{"changes":[{"key":"p%d","kind":"watchlist","item":"t%d"}]}`, i, i), 200)
	}
	page := read(profile+"/watchlist", 50)
	if page["more"] != true {
		t.Fatal("pagination")
	}
	read(fmt.Sprintf("%s/watchlist?after=%.0f", profile, page["cursor"]), 1)
	vault, err := db.NewAddonVault(random(32), 1)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	owner := me["account"].(string)
	pid := strings.TrimPrefix(profile, base+"/")
	if err = vault.Put(ctx, tx, owner, pid, "sample", []byte("secret")); err != nil {
		t.Fatal(err)
	}
	if data, err := vault.Get(ctx, tx, owner, pid, "sample"); err != nil || string(data) != "secret" {
		t.Fatal("vault round trip")
	}
	if _, err = vault.Get(ctx, tx, owner, strings.TrimPrefix(other, base+"/"), "sample"); err == nil {
		t.Fatal("profile leak")
	}
	if _, err = vault.Get(ctx, tx, call("GET", "/v1/me", foreign, "", 200)["account"].(string), pid, "sample"); err == nil {
		t.Fatal("account leak")
	}
	if _, err = tx.Exec(ctx, "UPDATE profile_addons SET ciphertext='broken' WHERE profile_id=$1", pid); err != nil {
		t.Fatal(err)
	}
	if _, err = vault.Get(ctx, tx, owner, pid, "sample"); err == nil {
		t.Fatal("tampered ciphertext")
	}
	if err = tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	call("DELETE", profile, access, "", 200)
	call("GET", profile+"/sync", access, "", 404)
	refresh := fmt.Sprintf(`{"refresh":"%s"}`, one["refresh"])
	next := call("POST", "/v1/refresh", "", refresh, 200)
	call("GET", "/v1/me", access, "", 401)
	call("GET", "/v1/me", next["access"].(string), "", 200)
	call("POST", "/v1/refresh", "", refresh, 401)
	call("GET", "/v1/me", next["access"].(string), "", 401)
	call("PUT", "/v1/password", second, `{"current":"secret-long-local-password","password":"new-long-local-password"}`, 200)
	call("GET", "/v1/me", second, "", 401)
	call("POST", "/v1/login", "", body, 401)
	fresh := call("POST", "/v1/login", "", strings.Replace(body, "secret-long-local-password", "new-long-local-password", 1), 200)["access"].(string)
	call("DELETE", "/v1/account", fresh, `{"password":"wrong-password","confirm":"DELETE"}`, 401)
	call("DELETE", "/v1/account", fresh, `{"password":"new-long-local-password","confirm":"delete"}`, 400)
	call("DELETE", "/v1/account", fresh, `{"password":"new-long-local-password","confirm":"DELETE"}`, 200)
	call("GET", "/v1/me", fresh, "", 401)
	call("POST", "/v1/login", "", strings.Replace(body, "secret-long-local-password", "new-long-local-password", 1), 401)
	call("POST", "/v1/logout", foreign, "", 200)
	call("GET", "/v1/me", foreign, "", 401)
}

func TestTVMaze(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.3", "::ffff:127.0.0.1", "::1", "192.0.2.1", "168.63.129.16"} {
		if public(netip.MustParseAddr(ip)) {
			t.Fatal(ip)
		}
	}
	for _, b := range []string{"null", "[{}]", strings.Repeat(" ", 262145) + "[]"} {
		if _, err := parseShows(strings.NewReader(b)); err == nil {
			t.Fatal("unsafe payload")
		}
	}
	rows, err := parseShows(strings.NewReader(`[{"show":{"name":"Example","id":7,"url":"http://localhost","summary":"<script>"}}]`))
	if err != nil || len(rows) != 1 || rows[0].Name != "Example" {
		t.Fatal("provider decode")
	}
	if os.Getenv("MOVIRUNE_LIVE_TVMAZE") == "1" {
		rows, err = searchShows(context.Background(), "Dark")
		if err != nil || len(rows) == 0 {
			t.Fatal("live series lookup", err)
		}
		t.Log(rows[0].Name, rows[0].ID)
	}
}

func TestTrustedProxyClientIdentity(t *testing.T) {
	proxied := api{proxyHeader: "Cf-Connecting-Ip"}
	for _, remote := range []string{"127.0.0.1:41000", "[::1]:41000"} {
		r := httptest.NewRequest("GET", "/v1/me", nil)
		r.RemoteAddr = remote
		r.Header.Set("CF-Connecting-IP", "203.0.113.9")
		if got := proxied.clientIP(r); got != "203.0.113.9" {
			t.Fatalf("trusted proxy client %s = %q", remote, got)
		}
		r.Header.Set("CF-Connecting-IP", "203.0.113.9, 10.0.0.1")
		host := "127.0.0.1"
		if remote == "[::1]:41000" {
			host = "::1"
		}
		if got := proxied.clientIP(r); got != host {
			t.Fatalf("multi-value proxy header accepted: %q", got)
		}
		r.Header.Set("CF-Connecting-IP", "not-an-ip")
		if got := proxied.clientIP(r); got == "not-an-ip" {
			t.Fatalf("invalid proxy header accepted: %q", got)
		}
	}
	r := httptest.NewRequest("GET", "/v1/me", nil)
	r.RemoteAddr = "192.0.2.10:41000"
	r.Header.Set("CF-Connecting-IP", "203.0.113.9")
	if got := proxied.clientIP(r); got != "192.0.2.10" {
		t.Fatalf("untrusted remote used proxy header: %q", got)
	}
	direct := api{}
	if got := direct.clientIP(r); got != "192.0.2.10" {
		t.Fatalf("header used without trusted proxy config: %q", got)
	}
}
