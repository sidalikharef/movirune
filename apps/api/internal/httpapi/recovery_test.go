package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type recoveryMockMailer struct {
	mu       sync.Mutex
	messages []struct{ to, subject, body string }
	fail     bool
}

func (m *recoveryMockMailer) Send(_ context.Context, to, subject, body string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return os.ErrDeadlineExceeded
	}
	m.messages = append(m.messages, struct{ to, subject, body string }{to, subject, body})
	return nil
}

func (m *recoveryMockMailer) snapshot() []struct{ to, subject, body string } {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]struct{ to, subject, body string }{}, m.messages...)
}

func TestRecoveryMailerConfiguration(t *testing.T) {
	t.Setenv("MOVIRUNE_SMTP_ADDR", "")
	t.Setenv("MOVIRUNE_SMTP_FROM", "")
	if newRecoveryMailerFromEnv() != nil {
		t.Fatal("unconfigured mailer must be nil")
	}
	t.Setenv("MOVIRUNE_SMTP_ADDR", "127.0.0.1:2525")
	t.Setenv("MOVIRUNE_SMTP_FROM", "Movirune <no-reply@example.org>")
	t.Setenv("MOVIRUNE_SMTP_USERNAME", "user")
	t.Setenv("MOVIRUNE_SMTP_PASSWORD", "")
	if newRecoveryMailerFromEnv() != nil {
		t.Fatal("partial SMTP credentials must not configure a mailer")
	}
	t.Setenv("MOVIRUNE_SMTP_PASSWORD", "secret")
	mailer := newRecoveryMailerFromEnv()
	if mailer == nil || !strings.Contains(mailer.(*smtpRecoveryMailer).from, "no-reply@example.org") {
		t.Fatal("valid SMTP configuration was rejected")
	}
	t.Setenv("MOVIRUNE_SMTP_FROM", "bad\r\nBcc: evil@example.org")
	if newRecoveryMailerFromEnv() != nil {
		t.Fatal("header injection was accepted")
	}
}

func TestPasswordRecoveryIntegration(t *testing.T) {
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
	mailer := &recoveryMockMailer{}
	h := newHandlerWithMailer(pool, nil, nil, mailer)
	request := func(method, path, access, body string) (int, string, map[string]any) {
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
		code, raw, obj := request(method, path, access, body)
		if code != status {
			t.Fatalf("%s %s = %d want %d body=%s", method, path, code, status, raw)
		}
		return obj
	}
	email := strings.ToLower("recover-" + token()[:10] + "@example.org")
	oldPassword := "old-long-local-password"
	registration := expect("POST", "/v1/register", "", `{"email":"`+email+`","password":"`+oldPassword+`","device":"test","name":"Recover","acceptTerms":true}`, 200)
	oldAccess := registration["access"].(string)

	unknown := expect("POST", "/v1/recovery/start", "", `{"email":"unknown-`+token()[:8]+`@example.org"}`, 200)
	if unknown["ok"] != true || unknown["deliveryAvailable"] != true {
		t.Fatalf("unexpected generic recovery response: %v", unknown)
	}
	if len(mailer.snapshot()) != 0 {
		t.Fatal("unknown email produced mail")
	}
	if code, _, _ := request("POST", "/v1/recovery/start", "", `{"email":"not-an-email"}`); code != 400 {
		t.Fatalf("invalid email status %d", code)
	}
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`","extra":true}`, 400)

	known := expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	if known["deliveryAvailable"] != unknown["deliveryAvailable"] || known["ok"] != unknown["ok"] {
		t.Fatal("recovery start response differs by account existence")
	}
	messages := mailer.snapshot()
	if len(messages) != 1 || messages[0].to != email || !strings.Contains(messages[0].body, "30 minutes") {
		t.Fatalf("unexpected recovery mail: %+v", messages)
	}
	tokenPattern := regexp.MustCompile(`Recovery code: ([A-Za-z0-9_-]{43})`)
	match := tokenPattern.FindStringSubmatch(messages[0].body)
	if len(match) != 2 || !validRecoveryToken(match[1]) {
		t.Fatal("recovery mail missing valid code")
	}
	firstToken := match[1]
	var digest []byte
	if err := pool.QueryRow(ctx, `SELECT c.digest FROM challenges c JOIN accounts a ON a.id=c.account_id WHERE a.email=$1 AND c.purpose='recover'`, email).Scan(&digest); err != nil {
		t.Fatal(err)
	}
	if string(digest) != string(hash(firstToken)) || len(digest) != 32 || strings.Contains(string(digest), firstToken) {
		t.Fatal("recovery challenge not stored as token digest")
	}

	// Requesting again invalidates the previous code without leaking either token.
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	messages = mailer.snapshot()
	if len(messages) != 2 {
		t.Fatal("second recovery mail missing")
	}
	secondToken := tokenPattern.FindStringSubmatch(messages[1].body)[1]
	if secondToken == firstToken {
		t.Fatal("recovery tokens were reused")
	}
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+firstToken+`","password":"new-long-local-password"}`, 401)
	expect("POST", "/v1/recovery/complete", "", `{"token":"not-a-token","password":"new-long-local-password"}`, 400)
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+secondToken+`","password":"short"}`, 400)
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+secondToken+`","password":"new-long-local-password","extra":1}`, 400)
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+token()+`","password":"new-long-local-password"}`, 401)

	// Expired token is rejected.
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	messages = mailer.snapshot()
	expiredToken := tokenPattern.FindStringSubmatch(messages[len(messages)-1].body)[1]
	if _, err = pool.Exec(ctx, `UPDATE challenges SET expires_at=now()-interval '1 second' WHERE digest=$1`, hash(expiredToken)); err != nil {
		t.Fatal(err)
	}
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+expiredToken+`","password":"new-long-local-password"}`, 401)

	// Fourth request is allowed; fifth is rate limited for the target.
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 429)
	messages = mailer.snapshot()
	validToken := tokenPattern.FindStringSubmatch(messages[len(messages)-1].body)[1]
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+validToken+`","password":"new-long-local-password"}`, 200)
	expect("POST", "/v1/recovery/complete", "", `{"token":"`+validToken+`","password":"another-long-password"}`, 401)
	if code, _, _ := request("GET", "/v1/me", oldAccess, ""); code != 401 {
		t.Fatalf("existing session not revoked: %d", code)
	}
	expect("POST", "/v1/login", "", `{"email":"`+email+`","password":"`+oldPassword+`","device":"test"}`, 401)
	newLogin := expect("POST", "/v1/login", "", `{"email":"`+email+`","password":"new-long-local-password","device":"test"}`, 200)
	if !validDeviceToken(newLogin["access"].(string)) {
		t.Fatal("new password login failed")
	}

	// Mail delivery failures return the same generic response and consume no usable code.
	h = newHandlerWithMailer(pool, nil, nil, mailer)
	mailer.mu.Lock()
	mailer.fail = true
	mailer.mu.Unlock()
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	mailer.mu.Lock()
	mailer.fail = false
	mailer.mu.Unlock()
	before := len(mailer.snapshot())
	expect("POST", "/v1/recovery/start", "", `{"email":"`+email+`"}`, 200)
	if len(mailer.snapshot()) != before+1 {
		t.Fatal("recovery did not recover after a delivery failure")
	}

	// No SMTP configuration reports unavailable without pretending delivery.
	plain := newHandler(pool, nil, nil)
	req := httptest.NewRequest("POST", "/v1/recovery/start", strings.NewReader(`{"email":"`+email+`"}`))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	plain.ServeHTTP(w, req)
	var unavailable map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &unavailable); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || unavailable["deliveryAvailable"] != false || unavailable["ok"] != true {
		t.Fatalf("unconfigured recovery response: %d %s", w.Code, w.Body.String())
	}
}

func TestPasswordRecoveryConcurrentComplete(t *testing.T) {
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
	mailer := &recoveryMockMailer{}
	h := newHandlerWithMailer(pool, nil, nil, mailer)
	do := func(path, body string) (int, string) {
		req := httptest.NewRequest("POST", path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		return w.Code, w.Body.String()
	}
	email := strings.ToLower("race-recover-" + token()[:8] + "@example.org")
	if code, raw := do("/v1/register", `{"email":"`+email+`","password":"old-long-local-password","device":"test","name":"Race","acceptTerms":true}`); code != 200 {
		t.Fatalf("register failed: %d %s", code, raw)
	}
	if code, raw := do("/v1/recovery/start", `{"email":"`+email+`"}`); code != 200 {
		t.Fatalf("start failed: %d %s", code, raw)
	}
	messages := mailer.snapshot()
	pattern := regexp.MustCompile(`Recovery code: ([A-Za-z0-9_-]{43})`)
	recoveryToken := pattern.FindStringSubmatch(messages[0].body)[1]
	var wg sync.WaitGroup
	results := make(chan int, 2)
	for _, password := range []string{"concurrent-new-pass-one", "concurrent-new-pass-two"} {
		wg.Add(1)
		go func(password string) {
			defer wg.Done()
			code, _ := do("/v1/recovery/complete", `{"token":"`+recoveryToken+`","password":"`+password+`"}`)
			results <- code
		}(password)
	}
	wg.Wait()
	close(results)
	success, invalid := 0, 0
	for status := range results {
		switch status {
		case 200:
			success++
		case 401:
			invalid++
		default:
			t.Fatalf("unexpected concurrent complete status %d", status)
		}
	}
	if success != 1 || invalid != 1 {
		t.Fatalf("token was redeemed more than once: success=%d invalid=%d", success, invalid)
	}
}
