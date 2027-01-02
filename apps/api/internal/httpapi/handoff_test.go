package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func TestHandoffValidation(t *testing.T) {
	season, episode := 1, 2
	duration := 600.0
	rate := 1.25
	track := 1
	valid := []handoffIntent{
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 120, Duration: &duration, Confirmed: true},
		{Item: "tmdb:tv:42:s1:e2", MediaType: "episode", Season: &season, Episode: &episode, Position: 0.5, Confirmed: true, Preferences: &handoffPreferences{AudioLanguage: "ja", SubtitleLanguage: "fr", AudioTrack: &track, PlaybackRate: &rate}},
	}
	for _, intent := range valid {
		if _, err := validateHandoffIntent(intent); err != nil {
			t.Fatalf("valid intent rejected: %+v: %v", intent, err)
		}
	}
	for _, intent := range []handoffIntent{
		{Item: "", MediaType: "movie", Position: 0, Confirmed: true},
		{Item: "tmdb:movie:42", MediaType: "live", Position: 0, Confirmed: true},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: false},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: -1, Confirmed: true},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 31536001, Confirmed: true},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: true, Season: &season},
		{Item: "tmdb:tv:42", MediaType: "episode", Position: 0, Confirmed: true},
		{Item: "tmdb:tv:42", MediaType: "episode", Position: 0, Confirmed: true, Season: &season},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 700, Duration: &duration, Confirmed: true},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: true, Preferences: &handoffPreferences{AudioLanguage: "english"}},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: true, Preferences: &handoffPreferences{SubtitleLanguage: "xx-1"}},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: true, Preferences: &handoffPreferences{AudioTrack: ptrInt(10000)}},
		{Item: "tmdb:movie:42", MediaType: "movie", Position: 0, Confirmed: true, Preferences: &handoffPreferences{PlaybackRate: ptrFloat(10)}},
	} {
		if _, err := validateHandoffIntent(intent); err == nil {
			t.Fatalf("invalid intent accepted: %+v", intent)
		}
	}
}

func TestHandoffIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err = db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	h := newHandler(pool, nil, nil)
	do := func(method, path, access, body string) (int, string, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if access != "" {
			req.Header.Set("Authorization", "Bearer "+access)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		raw := w.Body.String()
		obj := map[string]any{}
		if strings.HasPrefix(strings.TrimSpace(raw), "{") {
			_ = json.Unmarshal(w.Body.Bytes(), &obj)
		}
		return w.Code, raw, obj
	}
	expect := func(method, path, access, body string, status int) map[string]any {
		t.Helper()
		code, raw, obj := do(method, path, access, body)
		if code != status {
			t.Fatalf("%s %s = %d want %d body=%s", method, path, code, status, raw)
		}
		return obj
	}
	email := strings.ToLower("handoff-" + token()[:10] + "@example.org")
	registered := expect("POST", "/v1/register", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"Living room TV","name":"Viewer","acceptTerms":true}`, 200)
	sourceAccess := registered["access"].(string)
	sourceSession := expect("GET", "/v1/me", sourceAccess, "", 200)["session"].(string)
	targetAccess := expect("POST", "/v1/login", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"Bedroom TV"}`, 200)["access"].(string)
	targetSession := expect("GET", "/v1/me", targetAccess, "", 200)["session"].(string)
	foreignAccess := expect("POST", "/v1/register", "", `{"email":"foreign-`+token()[:8]+`@example.org","password":"secret-long-local-password","device":"Other","name":"Other","acceptTerms":true}`, 200)["access"].(string)

	profiles := expect("GET", "/v1/profiles", sourceAccess, "", 200)
	_ = profiles
	// List endpoint returns an array, so decode it explicitly.
	req := httptest.NewRequest("GET", "/v1/profiles", nil)
	req.Header.Set("Authorization", "Bearer "+sourceAccess)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	var profileList []map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &profileList); err != nil {
		t.Fatal(err)
	}
	var adultProfile, kidsProfile string
	for _, p := range profileList {
		if p["system_kind"] == "kids" {
			kidsProfile = p["id"].(string)
		} else if p["name"] == "Viewer" {
			adultProfile = p["id"].(string)
		}
	}
	lockedProfile := expect("POST", "/v1/profiles", sourceAccess, `{"name":"Locked","avatar":"cat","maxAge":21,"pin":"7458"}`, 200)["id"].(string)

	caps := func(handoff bool) map[string]any {
		return map[string]any{"play": true, "pause": true, "resume": true, "stop": true, "seek": true, "volume": true, "mute": true, "nextEpisode": true, "previousEpisode": true, "audioTracks": true, "subtitleTracks": true, "handoff": handoff}
	}
	playback := func(item, mediaType, state string, position float64, profile string) string {
		raw, _ := json.Marshal(map[string]any{
			"profileId": profile, "capabilities": caps(true),
			"playback": map[string]any{"item": item, "mediaType": mediaType, "title": "Arrival", "state": state, "position": position, "duration": 600, "volume": 0.7, "muted": false},
		})
		return string(raw)
	}
	newID := func() string {
		hexs := fmt.Sprintf("%x", hash(token()))[:32]
		return hexs[0:8] + "-" + hexs[8:12] + "-" + hexs[12:16] + "-" + hexs[16:20] + "-" + hexs[20:32]
	}
	// Guarantee UUID version nibble shape accepted by notificationIDPattern (any hex is accepted there).
	id1 := newID()
	createBody := func(id, source, target, profile, item, mediaType string, position float64, confirmed bool) string {
		raw, _ := json.Marshal(map[string]any{
			"id": id, "targetSessionId": target, "sourceSessionId": source, "profileId": profile,
			"intent": map[string]any{"item": item, "mediaType": mediaType, "position": position, "duration": 600, "confirmed": confirmed},
		})
		return string(raw)
	}

	// Both devices publish presence.
	expect("PUT", "/v1/connect/presence", sourceAccess, playback("tmdb:movie:42", "movie", "playing", 120, adultProfile), 200)
	expect("PUT", "/v1/connect/presence", targetAccess, playback("tmdb:movie:42", "movie", "idle", 0, adultProfile), 200)

	// Invalid requests and source/target guards.
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody("bad", sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 400)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, sourceSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 400)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, false), 400)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 300, true), 409)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:99", "movie", 120, true), 409)
	// Cross-account creation cannot reference another account's sessions.
	expect("POST", "/v1/connect/handoffs", foreignAccess, createBody(newID(), sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 404)

	// Target capability and offline checks.
	noHandoff, _ := json.Marshal(map[string]any{"profileId": adultProfile, "capabilities": caps(false), "playback": map[string]any{"state": "idle", "position": 0, "duration": 0, "volume": 0, "muted": false}})
	expect("PUT", "/v1/connect/presence", targetAccess, string(noHandoff), 200)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 409)
	expect("PUT", "/v1/connect/presence", targetAccess, playback("tmdb:movie:42", "movie", "idle", 0, adultProfile), 200)
	expect("PUT", "/v1/connect/presence", sourceAccess, playback("tmdb:movie:42", "movie", "idle", 120, adultProfile), 200)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 409)
	expect("PUT", "/v1/connect/presence", sourceAccess, playback("tmdb:movie:42", "movie", "playing", 120, kidsProfile), 200)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, kidsProfile, "tmdb:movie:42", "movie", 120, true), 403)
	expect("PUT", "/v1/connect/presence", sourceAccess, playback("tmdb:movie:42", "movie", "playing", 120, adultProfile), 200)

	// Successful create, idempotency and privacy.
	body1 := createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true)
	created := expect("POST", "/v1/connect/handoffs", targetAccess, body1, 200)
	if created["status"] != "pending" || created["sourceDevice"] != "Living room TV" || created["targetDevice"] != "Bedroom TV" {
		t.Fatalf("unexpected handoff: %v", created)
	}
	rawCreated, _ := json.Marshal(created)
	for _, forbidden := range []string{"https://", "token", "password", email} {
		if strings.Contains(string(rawCreated), forbidden) {
			t.Fatalf("handoff response leaked %q", forbidden)
		}
	}
	expect("POST", "/v1/connect/handoffs", targetAccess, body1, 200)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(id1, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 121, true), 409)
	expect("GET", "/v1/connect/handoffs/"+id1, foreignAccess, "", 404)
	expect("GET", "/v1/connect/handoffs/"+id1, sourceAccess, "", 200)
	expect("POST", "/v1/connect/handoffs/"+id1+"/accept", sourceAccess, `{}`, 404)
	expect("POST", "/v1/connect/handoffs/"+id1+"/started", targetAccess, `{}`, 409)

	pollTarget := expect("POST", "/v1/connect/handoffs/poll", targetAccess, `{}`, 200)
	if len(pollTarget["incoming"].([]any)) != 1 || pollTarget["incoming"].([]any)[0].(map[string]any)["id"] != id1 {
		t.Fatalf("target incoming poll: %v", pollTarget)
	}
	pollSource := expect("POST", "/v1/connect/handoffs/poll", sourceAccess, `{}`, 200)
	if len(pollSource["outgoing"].([]any)) != 1 || pollSource["outgoing"].([]any)[0].(map[string]any)["status"] != "pending" {
		t.Fatalf("source outgoing poll: %v", pollSource)
	}
	if list := expect("POST", "/v1/connect/handoffs/poll", foreignAccess, `{}`, 200); len(list["incoming"].([]any)) != 0 || len(list["outgoing"].([]any)) != 0 {
		t.Fatal("foreign account saw handoffs")
	}
	accept := expect("POST", "/v1/connect/handoffs/"+id1+"/accept", targetAccess, `{}`, 200)
	if accept["status"] != "accepted" {
		t.Fatalf("accept: %v", accept)
	}
	expect("POST", "/v1/connect/handoffs/"+id1+"/accept", targetAccess, `{}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id1+"/reject", sourceAccess, `{"reason":"no"}`, 404)
	started := expect("POST", "/v1/connect/handoffs/"+id1+"/started", targetAccess, `{"checkpointRevision":7}`, 200)
	if started["status"] != "started" || started["checkpointRevision"].(float64) != 7 {
		t.Fatalf("started: %v", started)
	}
	expect("POST", "/v1/connect/handoffs/"+id1+"/started", targetAccess, `{"checkpointRevision":7}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id1+"/reject", targetAccess, `{"reason":"late"}`, 409)
	if out := expect("POST", "/v1/connect/handoffs/poll", sourceAccess, `{}`, 200)["outgoing"].([]any)[0].(map[string]any); out["status"] != "started" {
		t.Fatalf("source did not observe started: %v", out)
	}

	// Rejection and failure propagation.
	id2 := newID()
	expect("POST", "/v1/connect/handoffs", sourceAccess, createBody(id2, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 200)
	expect("POST", "/v1/connect/handoffs/"+id2+"/reject", targetAccess, `{"reason":"user_declined"}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id2+"/accept", targetAccess, `{}`, 409)
	if out := expect("GET", "/v1/connect/handoffs/"+id2, sourceAccess, "", 200); out["status"] != "rejected" || out["error"] != "user_declined" {
		t.Fatalf("rejected handoff: %v", out)
	}
	id3 := newID()
	expect("POST", "/v1/connect/handoffs", sourceAccess, createBody(id3, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 200)
	expect("POST", "/v1/connect/handoffs/"+id3+"/accept", targetAccess, `{}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id3+"/failed", targetAccess, `{"reason":"no_source"}`, 200)
	if out := expect("GET", "/v1/connect/handoffs/"+id3, sourceAccess, "", 200); out["status"] != "failed" || out["error"] != "no_source" {
		t.Fatalf("failed handoff: %v", out)
	}
	expect("POST", "/v1/connect/handoffs/"+id3+"/failed", targetAccess, `{"reason":"Bad Reason"}`, 400)

	// Cancellation and expiry.
	id4 := newID()
	expect("POST", "/v1/connect/handoffs", sourceAccess, createBody(id4, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 200)
	expect("DELETE", "/v1/connect/handoffs/"+id4, sourceAccess, "", 404)           // method not registered
	expect("POST", "/v1/connect/handoffs/"+id4+"/cancel", targetAccess, `{}`, 404) // target did not initiate
	expect("POST", "/v1/connect/handoffs/"+id4+"/cancel", sourceAccess, `{}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id4+"/accept", targetAccess, `{}`, 409)
	id5 := newID()
	expect("POST", "/v1/connect/handoffs", sourceAccess, createBody(id5, sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 200)
	if _, err := pool.Exec(ctx, `UPDATE connect_handoffs SET expires_at=now()-interval '1 second' WHERE id=$1`, id5); err != nil {
		t.Fatal(err)
	}
	expect("POST", "/v1/connect/handoffs/poll", targetAccess, `{}`, 200)
	if out := expect("GET", "/v1/connect/handoffs/"+id5, sourceAccess, "", 200); out["status"] != "expired" {
		t.Fatalf("expired handoff: %v", out)
	}
	expect("POST", "/v1/connect/handoffs/"+id5+"/accept", targetAccess, `{}`, 409)

	// PIN-locked target profile requires a fresh controller unlock.
	expect("PUT", "/v1/connect/presence", sourceAccess, playback("tmdb:movie:42", "movie", "playing", 120, lockedProfile), 200)
	id6 := newID()
	expect("POST", "/v1/connect/handoffs", sourceAccess, createBody(id6, sourceSession, targetSession, lockedProfile, "tmdb:movie:42", "movie", 120, true), 200)
	expect("POST", "/v1/connect/handoffs/"+id6+"/accept", targetAccess, `{}`, 403)
	expect("POST", "/v1/profiles/"+lockedProfile+"/unlock", targetAccess, `{"pin":"7458"}`, 200)
	expect("POST", "/v1/connect/handoffs/"+id6+"/accept", targetAccess, `{}`, 200)

	// Revoked source session removes source authentication and blocks new handoffs.
	if _, err := pool.Exec(ctx, `UPDATE sessions SET revoked=true WHERE id=$1`, sourceSession); err != nil {
		t.Fatal(err)
	}
	expect("GET", "/v1/connect/handoffs/"+id6, sourceAccess, "", 401)
	expect("POST", "/v1/connect/handoffs", targetAccess, createBody(newID(), sourceSession, targetSession, adultProfile, "tmdb:movie:42", "movie", 120, true), 404)
	// Expired target credential cannot poll or act.
	if _, err := pool.Exec(ctx, `UPDATE sessions SET access_until=now()-interval '1 second' WHERE id=$1`, targetSession); err != nil {
		t.Fatal(err)
	}
	expect("POST", "/v1/connect/handoffs/poll", targetAccess, `{}`, 401)
}
