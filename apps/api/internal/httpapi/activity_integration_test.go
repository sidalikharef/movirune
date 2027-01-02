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

func TestActivityIntegration(t *testing.T) {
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
	handler := newHandler(pool, []string{"http://localhost:5173"}, nil)
	type obj map[string]any
	request := func(method, path, auth, body string) (int, obj) {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if auth != "" {
			r.Header.Set("Authorization", "Bearer "+auth)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		var result obj
		if strings.TrimSpace(w.Body.String()) != "" {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatalf("%s %s decode: %v body=%s", method, path, err, w.Body.String())
			}
		}
		return w.Code, result
	}
	email := "activity-" + token()[:12] + "@example.org"
	status, registered := request("POST", "/v1/register", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"Activity test","name":"Activity Viewer","acceptTerms":true}`)
	if status != 200 {
		t.Fatalf("register %d %v", status, registered)
	}
	access := registered["access"].(string)
	status, created := request("POST", "/v1/profiles", access, `{"name":"Activity","avatar":"orbit","maxAge":21}`)
	if status != 200 {
		t.Fatalf("create profile %d", status)
	}
	root := "/v1/profiles/" + created["id"].(string)
	sessionA := "12345678-1234-4234-8234-123456789abc"
	sessionB := "22345678-1234-4234-8234-123456789abc"
	post := func(session string, watched, duration int, completed bool) (int, obj) {
		return request("POST", root+"/activity", access, `{"sessionKey":"`+session+`","item":"tmdb:movie:10","mediaKind":"movie","watchedSeconds":`+itoa(watched)+`,"duration":`+itoa(duration)+`,"completed":`+map[bool]string{true: "true", false: "false"}[completed]+`}`)
	}
	if status, result := post(sessionA, 15, 100, false); status != 200 || result["watchedSeconds"].(float64) != 15 {
		t.Fatalf("record %d %v", status, result)
	}
	if status, result := post(sessionA, 15, 100, false); status != 200 || result["watchedSeconds"].(float64) != 15 {
		t.Fatalf("duplicate %d %v", status, result)
	}
	if status, result := post(sessionA, 45, 100, false); status != 200 || result["watchedSeconds"].(float64) != 45 {
		t.Fatalf("increase %d %v", status, result)
	}
	if status, result := post(sessionA, 30, 100, false); status != 200 || result["watchedSeconds"].(float64) != 45 {
		t.Fatalf("out-of-order %d %v", status, result)
	}
	if status, result := post(sessionA, 50, 100, true); status != 200 || result["completed"] != true {
		t.Fatalf("complete %d %v", status, result)
	}
	if status, _ := post(sessionB, 20, 0, false); status != 200 {
		t.Fatalf("second session %d", status)
	}
	status, summary := request("GET", root+"/activity/summary?timezoneOffsetMinutes=60", access, "")
	if status != 200 || summary["totalSeconds"].(float64) != 70 || summary["sessions"].(float64) != 2 || summary["completedSessions"].(float64) != 1 || summary["legacyIncluded"] != false {
		t.Fatalf("summary %d %v", status, summary)
	}
	if len(summary["months"].([]any)) < 1 || summary["streakDays"].(float64) < 1 || summary["yearCompletedSessions"].(float64) != 1 {
		t.Fatalf("summary breakdown %d %v", status, summary)
	}
	if status, prefs := request("PUT", root+"/activity/preferences", access, `{"enabled":false}`); status != 200 || prefs["enabled"] != false {
		t.Fatalf("disable %d %v", status, prefs)
	}
	if status, result := post(sessionB, 25, 0, false); status != 200 || result["recorded"] != false {
		t.Fatalf("disabled recording %d %v", status, result)
	}
	if status, result := request("DELETE", root+"/activity", access, ""); status != 200 || result["deleted"].(float64) != 2 {
		t.Fatalf("clear %d %v", status, result)
	}
	if status, summary = request("GET", root+"/activity/summary", access, ""); status != 200 || summary["totalSeconds"].(float64) != 0 {
		t.Fatalf("cleared summary %d %v", status, summary)
	}
	if status, _ := request("POST", root+"/activity", "", `{}`); status != 401 {
		t.Fatalf("unauthenticated activity %d", status)
	}
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	digits := ""
	for value > 0 {
		digits = string(rune('0'+value%10)) + digits
		value /= 10
	}
	return digits
}
