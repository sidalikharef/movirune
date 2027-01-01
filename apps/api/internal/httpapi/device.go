package httpapi

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

// This public verification origin is deliberately independent from untrusted Host
// and forwarding headers. A QR never carries a credential or device secret.
const deviceOrigin = "https://movirune-server.sidalikharef.cc"
const deviceVerification = deviceOrigin + "/device"
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 32 equally likely symbols

func newUserCode() string {
	b := random(8)
	for i := range b {
		b[i] = codeAlphabet[int(b[i])&31]
	}
	return string(b[:4]) + "-" + string(b[4:])
}

func normalizeUserCode(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if len(s) == 9 && s[4] == '-' {
		s = s[:4] + s[5:]
	}
	if len(s) != 8 {
		return ""
	}
	for _, c := range s {
		if !strings.ContainsRune(codeAlphabet, c) {
			return ""
		}
	}
	return s[:4] + "-" + s[4:]
}

func validDeviceToken(s string) bool {
	b, err := base64.RawURLEncoding.Strict().DecodeString(s)
	return err == nil && len(b) == 32 && len(s) == 43
}

func validDeviceLabel(s string) bool {
	return strings.TrimSpace(s) == s && len(s) > 0 && len(s) <= 80 && utf8.ValidString(s) &&
		strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) < 0
}

func (a *api) startDevice(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct{ Device string }
	if decode(r, &b) != nil || !validDeviceLabel(b.Device) {
		return nil, bad
	}
	if !a.allow("device-start:"+a.clientIP(r), 6) || !a.allow("device-start-global", 120) {
		return nil, busy
	}
	var secret, code string
	err := pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		// Serialize pruning/quota allocation even across API replicas.
		if _, err := tx.Exec(r.Context(), "SELECT pg_advisory_xact_lock(817370)"); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), "DELETE FROM device_pairings WHERE expires_at<=now()"); err != nil {
			return err
		}
		var count int
		if err := tx.QueryRow(r.Context(), "SELECT count(*) FROM device_pairings").Scan(&count); err != nil {
			return err
		}
		if count >= 3000 {
			return busy
		}
		for range 4 {
			secret, code = token(), newUserCode()
			tag, err := tx.Exec(r.Context(), "INSERT INTO device_pairings(device_digest,user_digest,device) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", hash(secret), hash(code), b.Device)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 1 {
				return nil
			}
		}
		return busy
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"deviceToken": secret, "userCode": code, "verificationUri": deviceVerification, "verificationUriComplete": deviceVerification + "?code=" + url.QueryEscape(code), "expiresIn": 600, "interval": 5}, nil
}

type devicePoll struct {
	Status   string `json:"status"`
	Interval int    `json:"interval"`
	Access   string `json:"access,omitempty"`
	Refresh  string `json:"refresh,omitempty"`
}

func (a *api) pollDevice(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct{ DeviceToken string }
	if decode(r, &b) != nil || !validDeviceToken(b.DeviceToken) {
		return nil, bad
	}
	if !a.allow("device-poll:"+a.clientIP(r), 60) {
		return nil, busy
	}
	result := devicePoll{Status: "expired", Interval: 5}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var device, account string
		var digest []byte
		var interval int
		var tooSoon bool
		err := tx.QueryRow(ctx, `SELECT device,coalesce(account_id::text,''),password_digest,poll_interval,next_poll_at>clock_timestamp()
 FROM device_pairings WHERE device_digest=$1 AND expires_at>clock_timestamp() FOR UPDATE`, hash(b.DeviceToken)).Scan(&device, &account, &digest, &interval, &tooSoon)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if tooSoon {
			result.Status = "slow_down"
			result.Interval = min(30, interval+5)
		} else {
			result.Status = "pending"
			result.Interval = interval
		}
		if _, err := tx.Exec(ctx, "UPDATE device_pairings SET poll_interval=$2,next_poll_at=clock_timestamp()+make_interval(secs=>$2::int) WHERE device_digest=$1", hash(b.DeviceToken), result.Interval); err != nil {
			return err
		}
		if tooSoon || account == "" {
			return nil
		}
		// A password change between consent and redemption invalidates the grant.
		// Lock the account before issuing an ordinary session, as password changes do.
		var current string
		err = tx.QueryRow(ctx, "SELECT password_hash FROM accounts WHERE id=$1 AND sha256(convert_to(password_hash,'UTF8'))=$2 FOR UPDATE", account, digest).Scan(&current)
		if errors.Is(err, pgx.ErrNoRows) {
			result.Status = "expired"
			_, err = tx.Exec(ctx, "DELETE FROM device_pairings WHERE device_digest=$1", hash(b.DeviceToken))
			return err
		}
		if err != nil {
			return err
		}
		// Check expiry again at the actual redemption point, after waiting on locks.
		tag, err := tx.Exec(ctx, "DELETE FROM device_pairings WHERE device_digest=$1 AND expires_at>clock_timestamp()", hash(b.DeviceToken))
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			result.Status = "expired"
			return nil
		}
		if err = ensureKidsProfile(ctx, tx, account); err != nil {
			return err
		}
		p := pair{token(), token()}
		sessionID, err := mintAccountSession(ctx, tx, account, device, p)
		if err != nil {
			return err
		}
		profileRows, err := tx.Query(ctx, "SELECT id::text FROM profiles WHERE account_id=$1 AND system_kind<>'kids' ORDER BY name,id", account)
		if err != nil {
			return err
		}
		profileIDs := []string{}
		for profileRows.Next() {
			var id string
			if err = profileRows.Scan(&id); err != nil {
				profileRows.Close()
				return err
			}
			profileIDs = append(profileIDs, id)
		}
		if err = profileRows.Err(); err != nil {
			profileRows.Close()
			return err
		}
		profileRows.Close()
		if len(profileIDs) > 0 {
			payload, _ := json.Marshal(map[string]any{"device": device, "session": sessionID, "title": "New device signed in"})
			today := time.Now().UTC().Format("2006-01-02")
			for _, profileID := range profileIDs {
				if _, err = tx.Exec(ctx, `INSERT INTO notifications(profile_id,kind,item,media_id,release_date,payload)
VALUES($1,'security',$2,NULL,$3::date,$4::jsonb) ON CONFLICT(profile_id,kind,item,release_date) DO NOTHING`, profileID, "device:"+sessionID, today, string(payload)); err != nil {
					return err
				}
			}
		}
		result.Status = "approved"
		result.Access, result.Refresh = p.Access, p.Refresh
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (a *api) cancelDevice(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct{ DeviceToken string }
	if decode(r, &b) != nil || !validDeviceToken(b.DeviceToken) {
		return nil, bad
	}
	if !a.allow("device-cancel:"+a.clientIP(r), 20) {
		return nil, busy
	}
	_, err := a.pool.Exec(r.Context(), "DELETE FROM device_pairings WHERE device_digest=$1", hash(b.DeviceToken))
	return nil, err
}

// The phone page has no cookies, bearer credentials, client-side storage,
// scripts, remote assets or redirects. It asks for fresh account credentials.
var devicePage = template.Must(template.New("device").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect your TV · Movirune</title>
<style>*,*:before,*:after{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#10111b;color:#f4efff;font:16px/1.5 system-ui,sans-serif;padding:24px}main{max-width:460px;width:100%;background:#1b1d2b;padding:clamp(20px,6vw,38px);border:1px solid #41445c;border-radius:24px}h1{font-size:30px;line-height:1.1;margin:12px 0}p{color:#c5c4d7}.brand{color:#c5adff;font-weight:800;letter-spacing:.14em}label{display:block;margin:16px 0 6px}input:not([type=checkbox]){width:100%;padding:13px;background:#12131d;color:#fff;border:1px solid #575a74;border-radius:10px;font:inherit}input[name=code]{text-transform:uppercase;letter-spacing:.15em;text-align:center;font-size:22px;font-weight:700}button{display:block;width:100%;margin-top:12px;padding:13px;border:1px solid #9a80e8;border-radius:12px;background:#c5adff;color:#19132a;font-size:16px;font-weight:700;cursor:pointer}button.secondary{background:transparent;color:#e0d4ff}input:focus-visible,button:focus-visible{outline:3px solid #fff;outline-offset:3px}.notice{padding:13px;background:#29253e;border-radius:12px}.error{color:#ffd0d0}small{display:block;margin-top:16px;color:#bab9cf}.terms{display:flex;gap:8px;align-items:flex-start;margin:14px 0}.terms input{width:auto;margin-top:4px}.terms a{color:#c5adff}</style></head>
<body><main><span class="brand">MOVIRUNE</span>{{if .Done}}<h1>TV connected</h1><p>Return to your TV. It will open the normal profile selection shortly. You can close this page.</p>{{else}}<h1>Connect your TV</h1><p class="notice">Only approve a code shown on a TV that you personally intend to sign in to. Never enter a code sent by someone else.</p>
{{if .Error}}<p class="error" role="alert">{{.Error}}</p>{{end}}
<form method="post" action="/device">
<label for="code">Code shown on TV</label><input name="code" id="code" value="{{.Code}}" required maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX">
<label for="email">Your account email</label><input name="email" id="email" type="email" required maxlength="254" autocomplete="username">
<label for="name">Display name (for new accounts)</label><input name="name" id="name" maxlength="80" autocomplete="name">
<label for="password">Account password (at least 12 characters)</label><input name="password" id="password" type="password" required minlength="12" maxlength="256" autocomplete="current-password">
<label class="terms"><input name="terms" type="checkbox" value="yes"> <span>I accept the <a href="https://movirune.sidalikharef.cc/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and <a href="https://movirune.sidalikharef.cc/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> when creating a new account.</span></label>
<label class="terms"><input name="confirm" type="checkbox" value="yes" required> <span>I checked the code on my TV and authorize this TV to sign in to my account.</span></label>
<button name="action" value="login" type="submit">Sign in and connect TV</button>
<button class="secondary" name="action" value="register" type="submit">Create account and connect TV</button>
</form><small>Pairing expires in 10 minutes. Creating an account uses the same account policy as the Movirune app. Existing profile PINs and Kids restrictions remain in effect.</small>{{end}}</main></body></html>`))

type devicePageData struct {
	Code, Error string
	Done        bool
}

func renderDevicePage(w http.ResponseWriter, status int, data devicePageData) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
	// Safari iOS drops Origin on same-site form POST when Referrer-Policy is no-referrer.
	w.Header().Set("Referrer-Policy", "strict-origin")
	w.Header().Set("X-Frame-Options", "DENY")
	w.WriteHeader(status)
	_ = devicePage.Execute(w, data)
}

func trustedDeviceOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin != "" {
		return origin == deviceOrigin
	}
	// Safari iOS may omit Origin on same-site form POST; strict-origin Referrer-Policy exposes only the trusted origin.
	ref := r.Header.Get("Referer")
	if ref == "" {
		return false
	}
	u, err := url.Parse(ref)
	return err == nil && u.Scheme == "https" && u.Host == "movirune-server.sidalikharef.cc" && u.User == nil
}

func (a *api) phoneDevice(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		if !a.allow("device-page:"+a.clientIP(r), 60) {
			renderDevicePage(w, 429, devicePageData{Error: "Please wait before trying again."})
			return
		}
		renderDevicePage(w, 200, devicePageData{Code: normalizeUserCode(r.URL.Query().Get("code"))})
		return
	}
	// Exact trusted origin evidence. Safari iOS may omit Origin; accept only exact Origin or exact trusted referrer origin.
	if !trustedDeviceOrigin(r) {
		renderDevicePage(w, 403, devicePageData{Error: "Open the official connection page from your TV."})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") || r.ParseForm() != nil {
		renderDevicePage(w, 400, devicePageData{Error: "Invalid request. Open a new code on your TV."})
		return
	}
	code := normalizeUserCode(r.PostForm.Get("code"))
	password := r.PostForm.Get("password")
	email, valid := accountCredentials(r.PostForm.Get("email"), password)
	action := r.PostForm.Get("action")
	displayName := strings.TrimSpace(r.PostForm.Get("name"))
	register := action == "register"
	termsAccepted := r.PostForm.Get("terms") == "yes"
	if code == "" || !valid || (action != "login" && action != "register") || r.PostForm.Get("confirm") != "yes" || (register && (!validDisplayName(displayName) || !termsAccepted)) {
		message := "Check your code, account details and confirmation."
		if register && (!validDisplayName(displayName) || !termsAccepted) {
			message = "Enter a display name and accept the Terms and Privacy Policy to create an account."
		}
		renderDevicePage(w, 400, devicePageData{Code: code, Error: message})
		return
	}
	if !a.allow("device-approval-global", 120) || !a.admit(r) {
		renderDevicePage(w, 429, devicePageData{Code: code, Error: "Please wait before trying again."})
		return
	}
	defer func() { <-a.slots }()
	if err := a.approveDevice(r.Context(), code, email, password, displayName, register); err != nil {
		// No account enumeration, reflected credential, DB error or code validity detail.
		renderDevicePage(w, 400, devicePageData{Code: code, Error: "Unable to connect. Check your account details, or request a new code on your TV."})
		return
	}
	renderDevicePage(w, 200, devicePageData{Done: true})
}

func (a *api) approveDevice(ctx context.Context, code, email, password, displayName string, register bool) error {
	// Persist the attempt BEFORE password verification so failed attempts count.
	tag, err := a.pool.Exec(ctx, `UPDATE device_pairings SET attempts=attempts+1 WHERE user_digest=$1 AND expires_at>clock_timestamp() AND account_id IS NULL AND attempts<8`, hash(code))
	if err != nil {
		return err
	}
	// Derive on both unknown-account and incorrect-password paths.
	u, err := a.prepareAccount(ctx, email, password, register)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return denied
	}
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var locked []byte
		if err := tx.QueryRow(ctx, "SELECT user_digest FROM device_pairings WHERE user_digest=$1 AND expires_at>clock_timestamp() AND account_id IS NULL FOR UPDATE", hash(code)).Scan(&locked); err != nil {
			return denied
		}
		// Full account password, never a profile PIN or bearer credential.
		if err := ensureAccount(ctx, tx, &u, email, register, displayName); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, "UPDATE device_pairings SET account_id=$1,password_digest=$2 WHERE user_digest=$3 AND expires_at>clock_timestamp() AND account_id IS NULL", u.ID, hash(u.PasswordHash), hash(code))
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return denied
		}
		return nil
	})
}
