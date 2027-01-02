package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func TestSessionManagementIntegration(t *testing.T) {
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
	if err = db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	handler := newHandler(pool, []string{"http://localhost:5173"}, nil)
	type obj map[string]any
	request := func(method, path, auth, body string) (int, obj) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if auth != "" {
			req.Header.Set("Authorization", "Bearer "+auth)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		result := obj{}
		if strings.HasPrefix(strings.TrimSpace(w.Body.String()), "[") {
			var list []any
			if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
				t.Fatalf("decode %s %s: %v body=%s", method, path, err, w.Body.String())
			}
			result["list"] = list
		} else if strings.TrimSpace(w.Body.String()) != "" {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatalf("decode %s %s: %v body=%s", method, path, err, w.Body.String())
			}
		}
		return w.Code, result
	}
	email := "device-" + token()[:12] + "@example.org"
	body := `{"email":"` + email + `","password":"secret-long-local-password","device":"Living room TV","name":"Device Viewer","acceptTerms":true}`
	status, registered := request("POST", "/v1/register", "", body)
	if status != 200 {
		t.Fatalf("register %d %v", status, registered)
	}
	access := registered["access"].(string)
	status, login := request("POST", "/v1/login", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"Pixel phone"}`)
	if status != 200 {
		t.Fatalf("login %d %v", status, login)
	}
	second := login["access"].(string)
	foreignEmail := "foreign-" + token()[:12] + "@example.org"
	status, foreign := request("POST", "/v1/register", "", `{"email":"`+foreignEmail+`","password":"secret-long-local-password","device":"Other","name":"Other","acceptTerms":true}`)
	if status != 200 {
		t.Fatalf("foreign register %d %v", status, foreign)
	}
	foreignAccess := foreign["access"].(string)
	_ = second
	status, me := request("GET", "/v1/me", access, "")
	if status != 200 {
		t.Fatalf("me %d", status)
	}
	sessionID := me["session"].(string)
	status, sessions := request("GET", "/v1/sessions", access, "")
	if status != 200 || len(sessions["list"].([]any)) != 2 {
		t.Fatalf("sessions %d %v", status, sessions)
	}
	for _, raw := range sessions["list"].([]any) {
		row := raw.(map[string]any)
		if _, ok := row["last_active_at"]; !ok {
			t.Fatalf("session missing last_active_at: %v", row)
		}
	}
	status, renamed := request("PUT", "/v1/sessions/"+sessionID, access, `{"device":"Cinema TV"}`)
	if status != 200 || renamed["device"] != "Cinema TV" {
		t.Fatalf("rename %d %v", status, renamed)
	}
	if status, _ = request("PUT", "/v1/sessions/"+sessionID, access, `{"device":"bad\nname"}`); status != 400 {
		t.Fatalf("invalid rename status %d", status)
	}
	if status, _ = request("PUT", "/v1/sessions/"+sessionID, foreignAccess, `{"device":"Hijack"}`); status != 404 {
		t.Fatalf("foreign rename status %d", status)
	}
	if status, _ = request("DELETE", "/v1/sessions/"+sessionID, access, ""); status != 200 {
		t.Fatalf("revoke status %d", status)
	}
	if status, _ = request("PUT", "/v1/sessions/"+sessionID, access, `{"device":"After revoke"}`); status != 401 {
		t.Fatalf("revoked rename status %d", status)
	}
}
