package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
	"net/http/httptest"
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
	handler := New(pool, []string{"http://localhost:5173"})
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
		return fmt.Sprintf(`{"email":"%s@example.org","password":"secret-long-local-password","device":"test"}`, token())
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
	call("PUT", profile, foreign, `{"name":"X","avatar":"x"}`, 404)
	call("DELETE", profile, foreign, "", 404)
	call("GET", profile+"/history", foreign, "", 404)
	watch := `{"changes":[{"key":"a","kind":"watchlist","item":"movie","base":0}]}`
	call("POST", profile+"/sync", foreign, watch, 404)
	write := func(data string, status int) obj { return call("POST", profile+"/sync", access, data, status) }
	write(watch, 200)
	write(watch, 200)
	write(strings.Replace(watch, "movie", "other", 1), 409)
	write(`{"changes":[{"key":"b","kind":"progress","item":"s1e1","series":"s","position":11,"duration":50},{"key":"c","kind":"preferences","item":"home","preferences":{"language":"en","audio":"fr","subtitles":"off","autoplay":true,"hidden":[]}}]}`, 200)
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
	call("POST", "/v1/logout", foreign, "", 200)
	call("GET", "/v1/me", foreign, "", 401)
}
