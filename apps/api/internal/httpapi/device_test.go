package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func TestDeviceCode(t *testing.T) {
	if len(codeAlphabet) != 32 {
		t.Fatal("code alphabet is not 32 symbols")
	}
	for range 100 {
		code := newUserCode()
		if len(code) != 9 || normalizeUserCode(code) != code || normalizeUserCode(strings.ToLower(strings.ReplaceAll(code, "-", ""))) != code {
			t.Fatal("invalid code")
		}
	}
	for _, s := range []string{"", "ABCD-1234", "ABCD-OOOO", "ABCD--EFGH", "ABCD-EFGH?", "éBCD-EFGH"} {
		if normalizeUserCode(s) != "" {
			t.Fatal("invalid code accepted")
		}
	}
	if !validDeviceToken(token()) || validDeviceToken(strings.Repeat("!", 43)) || validDeviceToken("short") {
		t.Fatal("device secret validation")
	}
	if !validDeviceLabel("Living room TV") || validDeviceLabel("TV\nX") || validDeviceLabel(" TV") {
		t.Fatal("device label validation")
	}
}

func TestDevicePhonePage(t *testing.T) {
	handler := New(nil, nil)
	request := httptest.NewRequest("GET", deviceVerification+"?code=ABCD-EFGH", nil)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, request)
	body := w.Body.String()
	if w.Code != 200 || !strings.Contains(body, "ABCD-EFGH") || !strings.Contains(body, "Create account and connect TV") || !strings.Contains(body, "Display name") || !strings.Contains(body, "Terms of Service") || !strings.Contains(body, "Privacy Policy") || w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "form-action 'self'") || w.Header().Get("Referrer-Policy") != "strict-origin" {
		t.Fatal("phone page missing confirmation or controls")
	}
	// Browser form POST reproduction: Safari iOS may omit Origin on same-site POST; strict-origin referrer carries exact origin.
	request = httptest.NewRequest("POST", deviceVerification, strings.NewReader("code=BAD&email=owner%40example.org&password=local-test-password&action=login&confirm=yes"))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Referer", deviceVerification+"?code=ABCD-EFGH")
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, request)
	if w.Code != 400 || !strings.Contains(w.Body.String(), "Check your code") || strings.Contains(w.Body.String(), "Open the official connection page") || w.Header().Get("Referrer-Policy") != "strict-origin" {
		t.Fatal("trusted same-origin referrer was not accepted")
	}
	// Exact trusted Origin still accepted.
	request = httptest.NewRequest("POST", deviceVerification, strings.NewReader("code=BAD&email=owner%40example.org&password=local-test-password&action=login&confirm=yes"))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Origin", deviceOrigin)
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, request)
	if w.Code != 400 || !strings.Contains(w.Body.String(), "Check your code") {
		t.Fatal("trusted origin was rejected")
	}
	// Missing/untrusted origin evidence fails before DB access. Null/wildcard/cross-origin never accepted.
	cases := []struct{ origin, referer string }{
		{"", ""},
		{"https://evil.invalid", ""},
		{"null", ""},
		{"*", ""},
		{"https://movirune-server.sidalikharef.cc.evil.invalid", ""},
		{"", "https://evil.invalid/device?code=ABCD-EFGH"},
		{"", "https://movirune-server.sidalikharef.cc.evil.invalid/device"},
		{"", "http://movirune-server.sidalikharef.cc/device?code=ABCD-EFGH"},
	}
	for _, c := range cases {
		request = httptest.NewRequest("POST", deviceVerification, strings.NewReader("code=ABCD-EFGH&email=owner%40example.org&password=local-test-password&action=login&confirm=yes"))
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if c.origin != "" {
			request.Header.Set("Origin", c.origin)
		}
		if c.referer != "" {
			request.Header.Set("Referer", c.referer)
		}
		w = httptest.NewRecorder()
		handler.ServeHTTP(w, request)
		if w.Code != 403 || strings.Contains(w.Body.String(), "local-test-password") {
			t.Fatalf("unauthorized form: origin=%q referer=%q code=%d body=%q", c.origin, c.referer, w.Code, w.Body.String())
		}
		// Missing Origin is rejected by the device handler (HTML). Wrong Origin is rejected by global origin gate (JSON) before handler.
		if c.origin == "" && !strings.Contains(w.Body.String(), "Open the official connection page") {
			t.Fatalf("missing origin should be rejected by handler: origin=%q referer=%q body=%q", c.origin, c.referer, w.Body.String())
		}
		if c.origin != "" && !strings.Contains(w.Body.String(), "origin_denied") {
			t.Fatalf("wrong origin should be rejected by origin gate: origin=%q referer=%q body=%q", c.origin, c.referer, w.Body.String())
		}
	}
	// Registration requires a display name and terms acceptance before approval.
	request = httptest.NewRequest("POST", deviceVerification, strings.NewReader("code=ABCD-EFGH&email=new%40example.org&password=local-test-password&action=register&confirm=yes&terms=no"))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Origin", deviceOrigin)
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, request)
	if w.Code != 400 || !strings.Contains(w.Body.String(), "display name") || !strings.Contains(w.Body.String(), "Terms") {
		t.Fatalf("registration terms validation missing: %d %q", w.Code, w.Body.String())
	}
}

func TestDeviceIntegration(t *testing.T) {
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
	h := New(pool, nil)
	call := func(path, body, access string) (int, map[string]any) {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if access != "" {
			r.Header.Set("Authorization", "Bearer "+access)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	start := func() map[string]any {
		t.Helper()
		status, body := call("/v1/device/start", `{"device":"Test TV"}`, "")
		if status != 200 || body["verificationUri"] != deviceVerification || body["expiresIn"] != float64(600) {
			t.Fatalf("start: %v", status)
		}
		u, err := url.Parse(body["verificationUriComplete"].(string))
		if err != nil || u.Query().Get("code") != body["userCode"] || strings.Contains(u.String(), body["deviceToken"].(string)) {
			t.Fatal("secret leaked to QR")
		}
		return body
	}
	wait := func(secret string) {
		t.Helper()
		if _, err := pool.Exec(ctx, "UPDATE device_pairings SET next_poll_at=now()-interval '1 second' WHERE device_digest=$1", hash(secret)); err != nil {
			t.Fatal(err)
		}
	}
	approve := func(code, email, password, action string) int {
		form := url.Values{"code": {code}, "email": {email}, "password": {password}, "action": {action}, "confirm": {"yes"}, "name": {"TV Viewer"}, "terms": {"yes"}}
		r := httptest.NewRequest("POST", deviceVerification, strings.NewReader(form.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("Origin", deviceOrigin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if strings.Contains(w.Body.String(), password) {
			t.Fatal("password reflected")
		}
		return w.Code
	}
	email := strings.ToLower(token()) + "@example.org"
	password := "local-device-test-password"
	grant := start()
	secret := grant["deviceToken"].(string)
	code := grant["userCode"].(string)
	pollJSON := `{"deviceToken":"` + secret + `"}`
	if _, body := call("/v1/device/poll", pollJSON, ""); body["status"] != "slow_down" || body["access"] != nil {
		t.Fatal("poll cooldown")
	}
	wait(secret)
	if _, body := call("/v1/device/poll", pollJSON, ""); body["status"] != "pending" || body["access"] != nil {
		t.Fatal("unapproved login")
	}
	if approve(code, email, password, "register") != 200 {
		t.Fatal("register and approve")
	}
	var initialProfile string
	if err := pool.QueryRow(ctx, "SELECT p.name FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE a.email=$1 AND p.system_kind=''", email).Scan(&initialProfile); err != nil || initialProfile != "TV Viewer" {
		t.Fatalf("initial adult profile missing: %q %v", initialProfile, err)
	}
	if approve(code, email, password, "login") == 200 {
		t.Fatal("approval replay")
	}
	wait(secret)
	var wg sync.WaitGroup
	results := make(chan map[string]any, 2)
	for range 2 {
		wg.Add(1)
		go func() { defer wg.Done(); _, body := call("/v1/device/poll", pollJSON, ""); results <- body }()
	}
	wg.Wait()
	close(results)
	var access string
	n := 0
	for body := range results {
		if body["status"] == "approved" {
			n++
			access = body["access"].(string)
			if !validDeviceToken(body["refresh"].(string)) {
				t.Fatal("invalid refresh")
			}
		}
	}
	if n != 1 {
		t.Fatal("device redemption not single-use")
	}
	if _, body := call("/v1/device/poll", pollJSON, ""); body["status"] != "expired" || body["access"] != nil {
		t.Fatal("replay not blocked")
	}
	r := httptest.NewRequest("GET", "/v1/me", nil)
	r.Header.Set("Authorization", "Bearer "+access)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	var identity map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &identity); err != nil || w.Code != 200 || identity["email"] != email {
		t.Fatal("wrong account identity")
	}
	var securityNotifications int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM notifications n JOIN profiles p ON p.id=n.profile_id JOIN accounts a ON a.id=p.account_id WHERE a.email=$1 AND n.kind='security' AND p.system_kind<>'kids'`, email).Scan(&securityNotifications); err != nil || securityNotifications != 1 {
		t.Fatalf("security notification after device approval = %d, %v", securityNotifications, err)
	}
	// An approved TV cannot obtain an existing profile unlock or parental grant.
	var grants int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM profile_access pa JOIN sessions s ON s.id=pa.session_id WHERE s.access_hash=$1", hash(access)).Scan(&grants); err != nil || grants != 0 {
		t.Fatal("unexpected inherited profile access")
	}
	canceled := start()
	s := canceled["deviceToken"].(string)
	if status, _ := call("/v1/device/cancel", `{"deviceToken":"`+s+`"}`, ""); status != 200 {
		t.Fatal("cancel")
	}
	if approve(canceled["userCode"].(string), email, password, "login") == 200 {
		t.Fatal("canceled code approved")
	}
	expired := start()
	s = expired["deviceToken"].(string)
	if _, err := pool.Exec(ctx, "UPDATE device_pairings SET expires_at=now()-interval '1 second' WHERE device_digest=$1", hash(s)); err != nil {
		t.Fatal(err)
	}
	if approve(expired["userCode"].(string), email, password, "login") == 200 {
		t.Fatal("expired code approved")
	}
	next := start()
	s = next["deviceToken"].(string)
	if approve(next["userCode"].(string), email, "incorrect-local-password", "login") == 200 {
		t.Fatal("incorrect credential approved")
	}
	if approve(next["userCode"].(string), email, password, "login") != 200 {
		t.Fatal("existing account approval failed")
	}
	// Use actual existing password-change handler to invalidate pending approval.
	r = httptest.NewRequest("PUT", "/v1/password", strings.NewReader(`{"current":"`+password+`","password":"changed-device-test-password"}`))
	r.Header.Set("Authorization", "Bearer "+access)
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatal("password change failed")
	}
	wait(s)
	if _, body := call("/v1/device/poll", `{"deviceToken":"`+s+`"}`, ""); body["status"] != "expired" || body["access"] != nil {
		t.Fatal("stale consent redeemed")
	}
}
