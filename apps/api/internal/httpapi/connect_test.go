package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"math"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func TestConnectCommandValidation(t *testing.T) {
	validID := "12345678-1234-4234-8234-123456789abc"
	for _, body := range []connectCommandRequest{
		{ID: validID, Sequence: 1, Type: "play"},
		{ID: validID, Sequence: 2, Type: "pause"},
		{ID: validID, Sequence: 3, Type: "resume"},
		{ID: validID, Sequence: 4, Type: "stop"},
		{ID: validID, Sequence: 5, Type: "next_episode"},
		{ID: validID, Sequence: 6, Type: "previous_episode"},
		{ID: strings.ToUpper(validID), Sequence: 7, Type: "seek", Position: ptrFloat(120.5)},
		{ID: validID, Sequence: 8, Type: "volume", Volume: ptrFloat(0.5)},
		{ID: validID, Sequence: 9, Type: "mute", Muted: ptrBool(true)},
		{ID: validID, Sequence: 10, Type: "audio_track", Track: ptrInt(1)},
		{ID: validID, Sequence: 11, Type: "subtitle_track", Track: ptrInt(0)},
	} {
		normalized, payload, digest, err := validateConnectCommand(body)
		if err != nil {
			t.Fatalf("valid command rejected: %+v: %v", body, err)
		}
		if normalized.ID != validID || len(digest) == 0 {
			t.Fatal("command was not normalized or hashed")
		}
		for _, other := range []connectCommandRequest{
			{ID: validID, Sequence: body.Sequence, Type: "pause"},
		} {
			if body.Type == "pause" {
				continue
			}
			_, _, otherDigest, err := validateConnectCommand(other)
			if err != nil {
				t.Fatal(err)
			}
			if string(otherDigest) == string(digest) {
				t.Fatal("different commands share a digest")
			}
		}
		_ = payload
	}
	for _, body := range []connectCommandRequest{
		{ID: "bad", Sequence: 1, Type: "play"},
		{ID: validID, Sequence: 0, Type: "play"},
		{ID: validID, Sequence: -1, Type: "play"},
		{ID: validID, Sequence: 1, Type: "shell"},
		{ID: validID, Sequence: 1, Type: "play", Position: ptrFloat(1)},
		{ID: validID, Sequence: 1, Type: "seek"},
		{ID: validID, Sequence: 1, Type: "seek", Position: ptrFloat(-1)},
		{ID: validID, Sequence: 1, Type: "seek", Position: ptrFloat(31536001)},
		{ID: validID, Sequence: 1, Type: "seek", Position: ptrFloat(1), Volume: ptrFloat(0.5)},
		{ID: validID, Sequence: 1, Type: "volume", Volume: ptrFloat(1.1)},
		{ID: validID, Sequence: 1, Type: "volume", Volume: ptrFloat(math.NaN())},
		{ID: validID, Sequence: 1, Type: "mute"},
		{ID: validID, Sequence: 1, Type: "mute", Muted: ptrBool(false), Track: ptrInt(1)},
		{ID: validID, Sequence: 1, Type: "audio_track", Track: ptrInt(-1)},
		{ID: validID, Sequence: 1, Type: "subtitle_track", Track: ptrInt(10000)},
	} {
		if _, _, _, err := validateConnectCommand(body); err == nil {
			t.Fatalf("invalid command accepted: %+v", body)
		}
	}
}

func TestConnectPlaybackAndCapabilityValidation(t *testing.T) {
	good := connectPlayback{
		Item: "tmdb:movie:42", MediaType: "movie", Title: "Le Voyage — رحلة 銀河", State: "playing",
		Poster: "https://image.tmdb.org/t/p/w500/poster.jpg", Position: 10, Duration: 120, Volume: 0.8,
		AudioTracks:    []connectTrack{{ID: 1, Label: "Japanese", Selected: true}},
		SubtitleTracks: []connectTrack{{ID: 2, Label: "Français"}},
	}
	if err := validateConnectPlayback(good); err != nil {
		t.Fatalf("valid playback rejected: %v", err)
	}
	for _, mutate := range []func(*connectPlayback){
		func(p *connectPlayback) { p.State = "hacked" },
		func(p *connectPlayback) { p.MediaType = "script" },
		func(p *connectPlayback) { p.Title = "line\nbreak" },
		func(p *connectPlayback) { p.Poster = "https://evil.example/poster.jpg" },
		func(p *connectPlayback) { p.Poster = "http://image.tmdb.org/t/p/w500/poster.jpg" },
		func(p *connectPlayback) { p.Volume = -0.1 },
		func(p *connectPlayback) { p.Volume = 1.1 },
		func(p *connectPlayback) { p.Position = 200 },
		func(p *connectPlayback) { p.AudioTracks = []connectTrack{{ID: 1, Label: "a"}, {ID: 1, Label: "b"}} },
		func(p *connectPlayback) { p.SubtitleTracks = []connectTrack{{ID: 1, Label: "bad\x00label"}} },
	} {
		p := good
		mutate(&p)
		if err := validateConnectPlayback(p); err == nil {
			t.Fatalf("invalid playback accepted: %+v", p)
		}
	}
	caps := connectCapabilities{Play: true, Seek: true}
	if !caps.supports("play") || !caps.supports("seek") || caps.supports("stop") || caps.supports("shell") {
		t.Fatal("capability mapping incorrect")
	}
}

func ptrFloat(v float64) *float64 { return &v }
func ptrBool(v bool) *bool        { return &v }
func ptrInt(v int) *int           { return &v }

type connectTestResponse struct {
	status int
	raw    string
	body   map[string]any
	list   []any
}

func (r connectTestResponse) object(t *testing.T) map[string]any {
	t.Helper()
	if r.body == nil {
		t.Fatalf("expected object response, got %q", r.raw)
	}
	return r.body
}

func TestConnectIntegration(t *testing.T) {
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
	h := newHandler(pool, []string{"http://localhost:5173"}, nil)

	do := func(method, path, access, body string) connectTestResponse {
		t.Helper()
		var reader *strings.Reader
		if body == "" {
			reader = strings.NewReader("")
		} else {
			reader = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, path, reader)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if access != "" {
			req.Header.Set("Authorization", "Bearer "+access)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		res := connectTestResponse{status: w.Code, raw: w.Body.String()}
		trimmed := strings.TrimSpace(w.Body.String())
		if strings.HasPrefix(trimmed, "[") {
			if err := json.Unmarshal(w.Body.Bytes(), &res.list); err != nil {
				t.Fatalf("decode list %s %s: %v body=%s", method, path, err, w.Body.String())
			}
		} else if strings.HasPrefix(trimmed, "{") {
			if err := json.Unmarshal(w.Body.Bytes(), &res.body); err != nil {
				t.Fatalf("decode object %s %s: %v body=%s", method, path, err, w.Body.String())
			}
		}
		return res
	}
	expect := func(method, path, access, body string, status int) connectTestResponse {
		t.Helper()
		res := do(method, path, access, body)
		if res.status != status {
			t.Fatalf("%s %s = %d want %d body=%s", method, path, res.status, status, res.raw)
		}
		if strings.Contains(res.raw, "source-url-secret") || strings.Contains(res.raw, "password") {
			t.Fatal("sensitive value leaked")
		}
		return res
	}
	register := func(device string) (string, string) {
		t.Helper()
		email := "connect-" + token()[:12] + "@example.org"
		body := `{"email":"` + email + `","password":"secret-long-local-password","device":"` + device + `","name":"Viewer","acceptTerms":true}`
		res := expect("POST", "/v1/register", "", body, 200)
		access := res.object(t)["access"].(string)
		me := expect("GET", "/v1/me", access, "", 200).object(t)
		return access, me["session"].(string)
	}

	// Create the main account directly so multiple sessions can share it.
	email := "connect-" + token()[:12] + "@example.org"
	registerBody := `{"email":"` + email + `","password":"secret-long-local-password","device":"Living room TV","name":"Viewer","acceptTerms":true}`
	targetAccess := expect("POST", "/v1/register", "", registerBody, 200).object(t)["access"].(string)
	targetSession := expect("GET", "/v1/me", targetAccess, "", 200).object(t)["session"].(string)
	loginBody := `{"email":"` + email + `","password":"secret-long-local-password","device":"Pixel phone"}`
	controllerAccess := expect("POST", "/v1/login", "", loginBody, 200).object(t)["access"].(string)
	controllerSession := expect("GET", "/v1/me", controllerAccess, "", 200).object(t)["session"].(string)
	tabletAccess := expect("POST", "/v1/login", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"Tablet"}`, 200).object(t)["access"].(string)
	foreignAccess, _ := register("Other TV")

	profilesRes := expect("GET", "/v1/profiles", targetAccess, "", 200)
	if len(profilesRes.list) < 2 {
		t.Fatalf("expected kids and adult profiles: %v", profilesRes.raw)
	}
	var adultProfile, kidsProfile string
	for _, raw := range profilesRes.list {
		p := raw.(map[string]any)
		if p["system_kind"] == "kids" {
			kidsProfile = p["id"].(string)
		} else if p["name"] == "Viewer" {
			adultProfile = p["id"].(string)
		}
	}
	if adultProfile == "" || kidsProfile == "" {
		t.Fatalf("missing profiles: %s", profilesRes.raw)
	}
	lockedProfile := expect("POST", "/v1/profiles", targetAccess, `{"name":"Locked","avatar":"cat","maxAge":21,"pin":"7458"}`, 200).object(t)["id"].(string)
	teenProfile := expect("POST", "/v1/profiles", targetAccess, `{"name":"Teen","avatar":"cat","maxAge":12}`, 200).object(t)["id"].(string)

	caps := func(values map[string]bool) map[string]any {
		out := map[string]any{"play": true, "pause": true, "resume": true, "stop": true, "seek": true, "volume": true, "mute": true, "nextEpisode": true, "previousEpisode": true, "audioTracks": true, "subtitleTracks": true}
		for key, value := range values {
			out[key] = value
		}
		return out
	}
	playback := func(title string) map[string]any {
		return map[string]any{
			"item": "tmdb:movie:42", "mediaType": "movie", "title": title, "state": "playing",
			"poster": "https://image.tmdb.org/t/p/w500/poster.jpg", "position": 12.5, "duration": 100, "volume": 0.7,
			"audioTracks":    []map[string]any{{"id": 1, "label": "English", "selected": true}},
			"subtitleTracks": []map[string]any{{"id": 2, "label": "Français"}},
		}
	}
	presenceBody := func(profile string, capabilities map[string]any, state map[string]any) string {
		raw, err := json.Marshal(map[string]any{"profileId": profile, "capabilities": capabilities, "playback": state})
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	commandBody := func(id string, seq int64, typ string, extra map[string]any) string {
		m := map[string]any{"id": id, "sequence": seq, "type": typ}
		for key, value := range extra {
			m[key] = value
		}
		raw, err := json.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	attachPath := "/v1/connect/devices/" + targetSession + "/attach"
	commandPath := "/v1/connect/devices/" + targetSession + "/commands"
	newID := func() string {
		b := make([]byte, 6)
		_, _ = rand.Read(b)
		return "aaaaaaaa-bbbb-4ccc-8ddd-" + hex.EncodeToString(b)
	}

	// Default disabled, presence validation and profile validation.
	expect("PUT", "/v1/connect/settings", targetAccess, `{"remoteEnabled":true,"extra":true}`, 400)
	expect("PUT", "/v1/connect/settings", targetAccess, `{}`, 400)
	expect("PUT", "/v1/connect/presence", targetAccess, `{"profileId":"`+adultProfile+`","capabilities":{},"playback":{"state":"playing","title":"x","extra":1}}`, 400)
	expect("PUT", "/v1/connect/presence", targetAccess, `{"profileId":"`+adultProfile+`","capabilities":{},"playback":{"state":"playing","poster":"https://evil.example/x.jpg"}}`, 400)
	expect("PUT", "/v1/connect/presence", targetAccess, `{"profileId":"`+adultProfile+`","capabilities":{},"playback":{"state":"playing","title":"line\nbreak"}}`, 400)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody("12345678-1234-4234-8234-123456789abc", caps(nil), playback("x")), 404)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(nil), playback("Arrival")), 200)
	expect("POST", attachPath, controllerAccess, `{}`, 403)
	expect("GET", "/v1/connect/devices", controllerAccess, "", 200)
	// Explicit opt-in.
	settings := expect("PUT", "/v1/connect/settings", targetAccess, `{"remoteEnabled":true}`, 200).object(t)
	if settings["remoteEnabled"] != true {
		t.Fatal("settings not enabled")
	}
	expect("POST", attachPath, targetAccess, `{}`, 400)
	expect("POST", attachPath, foreignAccess, `{}`, 404)
	attach := expect("POST", attachPath, controllerAccess, `{}`, 200).object(t)
	if attach["attached"] != true || attach["nextSequence"].(float64) != 1 {
		t.Fatalf("unexpected attach: %v", attach)
	}
	deviceSnap := attach["device"].(map[string]any)
	if deviceSnap["online"] != true || deviceSnap["remoteEnabled"] != true || deviceSnap["playback"].(map[string]any)["title"] != "Arrival" {
		t.Fatalf("unexpected device snapshot: %v", deviceSnap)
	}
	devices := expect("GET", "/v1/connect/devices", controllerAccess, "", 200).object(t)["devices"].([]any)
	foundTarget := false
	for _, raw := range devices {
		d := raw.(map[string]any)
		if d["id"] == targetSession {
			foundTarget = true
			if d["online"] != true || d["remoteEnabled"] != true || d["isCurrent"] != false || d["profileId"] != adultProfile {
				t.Fatalf("unexpected listed device: %v", d)
			}
		}
		if d["isCurrent"] == true && d["id"] != controllerSession {
			t.Fatal("wrong current marker")
		}
	}
	if !foundTarget {
		t.Fatal("target device missing from list")
	}
	if foreignDevices := expect("GET", "/v1/connect/devices", foreignAccess, "", 200).object(t)["devices"].([]any); len(foreignDevices) != 1 {
		t.Fatalf("foreign account saw extra devices: %v", foreignDevices)
	}
	expect("POST", commandPath, foreignAccess, commandBody(newID(), 1, "pause", nil), 404)

	// Command schema strictness and idempotency.
	badBodies := []string{
		`{"id":"bad","sequence":1,"type":"pause"}`,
		`{"id":"` + newID() + `","sequence":0,"type":"pause"}`,
		`{"id":"` + newID() + `","sequence":1,"type":"pause","extra":true}`,
		`{"id":"` + newID() + `","sequence":1,"type":"shell"}`,
		`{"id":"` + newID() + `","sequence":1,"type":"pause","position":1}`,
		`{"id":"` + newID() + `","sequence":1,"type":"seek","position":-1}`,
		`{"id":"` + newID() + `","sequence":1,"type":"volume","volume":2}`,
		`{"id":"` + newID() + `","sequence":1,"type":"mute"}`,
		`{"id":"` + newID() + `","sequence":1,"type":"audio_track","track":10000}`,
		`{"id":"` + newID() + `","sequence":1,"type":"pause","url":"https://evil.example/source-url-secret"}`,
	}
	for _, body := range badBodies {
		expect("POST", commandPath, controllerAccess, body, 400)
	}

	// Capability gating.
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(map[string]bool{"seek": false}), playback("Arrival")), 200)
	pauseID := newID()
	pausePayload := commandBody(pauseID, 1, "pause", nil)
	created := expect("POST", commandPath, controllerAccess, pausePayload, 200).object(t)
	if created["status"] != "pending" || created["idempotent"] != false {
		t.Fatalf("unexpected command creation: %v", created)
	}
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 2, "seek", map[string]any{"position": 30}), 409)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(nil), playback("Arrival")), 200)

	// Target polling, acking and duplicate prevention.
	poll := expect("POST", "/v1/connect/poll", targetAccess, "", 200).object(t)
	commands := poll["commands"].([]any)
	if len(commands) != 1 {
		t.Fatalf("expected one delivered command, got %v", poll)
	}
	delivered := commands[0].(map[string]any)
	if delivered["id"] != pauseID || delivered["status"] != "delivered" || delivered["controller"].(map[string]any)["device"] != "Pixel phone" {
		t.Fatalf("unexpected delivered command: %v", delivered)
	}
	controllers := poll["controllers"].([]any)
	if len(controllers) != 1 || controllers[0].(map[string]any)["id"] != controllerSession {
		t.Fatalf("controller not visible to target: %v", poll)
	}
	if again := expect("POST", "/v1/connect/poll", targetAccess, "", 200).object(t); len(again["commands"].([]any)) != 0 {
		t.Fatal("delivered command was redelivered")
	}
	duplicate := expect("POST", commandPath, controllerAccess, pausePayload, 200).object(t)
	if duplicate["idempotent"] != true || duplicate["id"] != pauseID {
		t.Fatalf("duplicate command was not idempotent: %v", duplicate)
	}
	expect("POST", commandPath, controllerAccess, commandBody(pauseID, 1, "stop", nil), 409)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 1, "pause", nil), 409) // stale sequence
	expect("POST", "/v1/connect/commands/"+pauseID+"/ack", targetAccess, `{"status":"completed","error":"x"}`, 400)
	expect("POST", "/v1/connect/commands/"+pauseID+"/ack", targetAccess, `{"status":"failed"}`, 400)
	ack := expect("POST", "/v1/connect/commands/"+pauseID+"/ack", targetAccess, `{"status":"completed"}`, 200).object(t)
	if ack["status"] != "completed" {
		t.Fatalf("unexpected ack: %v", ack)
	}
	expect("POST", "/v1/connect/commands/"+pauseID+"/ack", targetAccess, `{"status":"completed"}`, 200)
	expect("POST", "/v1/connect/commands/"+pauseID+"/ack", targetAccess, `{"status":"failed","error":"decoder"}`, 409)
	expect("POST", "/v1/connect/commands/"+pauseID+"/ack", controllerAccess, `{"status":"completed"}`, 404)
	statusRes := expect("GET", commandPath+"/"+pauseID, controllerAccess, "", 200).object(t)
	if statusRes["status"] != "completed" {
		t.Fatalf("unexpected status: %v", statusRes)
	}
	expect("GET", commandPath+"/"+pauseID, tabletAccess, "", 404)
	expect("GET", commandPath+"/"+pauseID, foreignAccess, "", 404)

	// Concurrent identical controller submission returns one command.
	concurrentID := newID()
	concurrentBody := commandBody(concurrentID, 10, "volume", map[string]any{"volume": 0.4})
	var wg sync.WaitGroup
	results := make(chan connectTestResponse, 2)
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- do("POST", commandPath, controllerAccess, concurrentBody)
		}()
	}
	wg.Wait()
	close(results)
	idempotent := 0
	for res := range results {
		if res.status != 200 || res.object(t)["id"] != concurrentID {
			t.Fatalf("concurrent duplicate failed: %d %s", res.status, res.raw)
		}
		if res.object(t)["idempotent"] == true {
			idempotent++
		}
	}
	if idempotent != 1 {
		t.Fatalf("expected exactly one idempotent retry, got %d", idempotent)
	}
	poll = expect("POST", "/v1/connect/poll", targetAccess, "", 200).object(t)
	if len(poll["commands"].([]any)) != 1 {
		t.Fatal("concurrent duplicate was queued twice")
	}
	for _, raw := range poll["commands"].([]any) {
		cmd := raw.(map[string]any)
		expect("POST", "/v1/connect/commands/"+cmd["id"].(string)+"/ack", targetAccess, `{"status":"failed","error":"decoder"}`, 200)
	}

	// Expiry and stale commands.
	expiringID := newID()
	expect("POST", commandPath, controllerAccess, commandBody(expiringID, 20, "pause", nil), 200)
	if _, err := pool.Exec(ctx, `UPDATE connect_commands SET expires_at=now()-interval '1 second' WHERE device_session_id=$1 AND command_id=$2`, targetSession, expiringID); err != nil {
		t.Fatal(err)
	}
	if poll := expect("POST", "/v1/connect/poll", targetAccess, "", 200).object(t); len(poll["commands"].([]any)) != 0 {
		t.Fatal("expired command delivered")
	}
	if expired := expect("GET", commandPath+"/"+expiringID, controllerAccess, "", 200).object(t); expired["status"] != "expired" {
		t.Fatalf("expired command status: %v", expired)
	}
	expect("POST", "/v1/connect/commands/"+expiringID+"/ack", targetAccess, `{"status":"completed"}`, 409)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 19, "pause", nil), 409)

	// Multiple controllers and detachment.
	tabletAttach := expect("POST", attachPath, tabletAccess, `{}`, 200).object(t)
	if tabletAttach["nextSequence"].(float64) != 1 {
		t.Fatalf("tablet sequence: %v", tabletAttach)
	}
	tabletCmd := expect("POST", commandPath, tabletAccess, commandBody(newID(), 1, "stop", nil), 200).object(t)
	_ = tabletCmd
	poll = expect("POST", "/v1/connect/poll", targetAccess, "", 200).object(t)
	if len(poll["controllers"].([]any)) != 2 {
		t.Fatalf("expected two controllers: %v", poll)
	}
	expect("POST", "/v1/connect/commands/"+poll["commands"].([]any)[0].(map[string]any)["id"].(string)+"/ack", targetAccess, `{"status":"completed"}`, 200)
	expect("DELETE", attachPath, tabletAccess, "", 200)
	expect("POST", commandPath, tabletAccess, commandBody(newID(), 2, "pause", nil), 403)
	devices = expect("GET", "/v1/connect/devices", controllerAccess, "", 200).object(t)["devices"].([]any)
	for _, raw := range devices {
		d := raw.(map[string]any)
		if d["id"] == targetSession && d["activeControllers"].(float64) != 1 {
			t.Fatalf("controller count not updated: %v", d)
		}
	}

	// Offline presence and recovery.
	if _, err := pool.Exec(ctx, `UPDATE connect_presence SET expires_at=now()-interval '1 second' WHERE session_id=$1`, targetSession); err != nil {
		t.Fatal(err)
	}
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 30, "pause", nil), 409)
	expect("POST", attachPath, controllerAccess, `{}`, 409)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(nil), playback("Arrival — again")), 200)
	expect("POST", attachPath, controllerAccess, `{}`, 200)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(map[string]bool{"pause": false}), playback("Arrival — again")), 200)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 31, "pause", nil), 409)

	// Disabling remote control revokes controllers and cancels pending work.
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(nil), playback("Arrival — again")), 200)
	pendingID := newID()
	expect("POST", commandPath, controllerAccess, commandBody(pendingID, 40, "pause", nil), 200)
	expect("DELETE", attachPath, controllerAccess, "", 200)
	expect("POST", attachPath, controllerAccess, `{}`, 200)
	pendingID2 := newID()
	expect("POST", commandPath, controllerAccess, commandBody(pendingID2, 50, "pause", nil), 200)
	expect("PUT", "/v1/connect/settings", targetAccess, `{"remoteEnabled":false}`, 200)
	expect("POST", attachPath, controllerAccess, `{}`, 403)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 60, "pause", nil), 403)
	cancelled := expect("GET", commandPath+"/"+pendingID2, controllerAccess, "", 200).object(t)
	if cancelled["status"] != "cancelled" || cancelled["error"] != "remote_disabled" {
		t.Fatalf("pending command not cancelled: %v", cancelled)
	}
	expect("PUT", "/v1/connect/settings", targetAccess, `{"remoteEnabled":true}`, 200)
	expect("POST", attachPath, controllerAccess, `{}`, 200)

	// Kids, restricted and PIN-locked profiles cannot be controlled without unlock.
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(kidsProfile, caps(nil), playback("Kids")), 200)
	expect("POST", attachPath, controllerAccess, `{}`, 403)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 70, "pause", nil), 403)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(teenProfile, caps(nil), playback("Teen")), 200)
	expect("POST", attachPath, controllerAccess, `{}`, 403)
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(lockedProfile, caps(nil), playback("Locked")), 200)
	expect("POST", attachPath, controllerAccess, `{}`, 403)
	expect("POST", "/v1/profiles/"+lockedProfile+"/unlock", controllerAccess, `{"pin":"7458"}`, 200)
	expect("POST", attachPath, controllerAccess, `{}`, 200)
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 71, "pause", nil), 200)
	if _, err := pool.Exec(ctx, `UPDATE profile_access SET expires_at=now()-interval '1 second' WHERE profile_id=$1 AND session_id=$2`, lockedProfile, controllerSession); err != nil {
		t.Fatal(err)
	}
	expect("POST", commandPath, controllerAccess, commandBody(newID(), 72, "pause", nil), 403)
	expect("POST", attachPath, controllerAccess, `{}`, 403)

	// Expired controller credentials and revoked target sessions.
	expect("PUT", "/v1/connect/presence", targetAccess, presenceBody(adultProfile, caps(nil), playback("Arrival")), 200)
	if _, err := pool.Exec(ctx, `UPDATE sessions SET access_until=now()-interval '1 second' WHERE id=$1`, controllerSession); err != nil {
		t.Fatal(err)
	}
	expect("GET", "/v1/connect/devices", controllerAccess, "", 401)
	expect("POST", "/v1/connect/poll", targetAccess, "", 200)
	expect("DELETE", "/v1/sessions/"+targetSession, tabletAccess, "", 200)
	expect("POST", "/v1/connect/poll", targetAccess, "", 401)
	// tabletAccess was revoked? no, target session revoked is current of TV only.
	afterRevoke := expect("GET", "/v1/connect/devices", tabletAccess, "", 200).object(t)["devices"].([]any)
	for _, raw := range afterRevoke {
		if raw.(map[string]any)["id"] == targetSession {
			t.Fatal("revoked session still listed")
		}
	}
	expect("POST", attachPath, tabletAccess, `{}`, 404)
}
