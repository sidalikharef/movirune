package httpapi

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

const recoveryTTL = 30 * time.Minute

type passwordRecoveryMailer interface {
	Send(ctx context.Context, to, subject, body string) error
}

type smtpRecoveryMailer struct {
	addr     string
	host     string
	from     string
	username string
	password string
}

func newRecoveryMailerFromEnv() passwordRecoveryMailer {
	addr := strings.TrimSpace(os.Getenv("MOVIRUNE_SMTP_ADDR"))
	from := strings.TrimSpace(os.Getenv("MOVIRUNE_SMTP_FROM"))
	if addr == "" && from == "" {
		return nil
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil || host == "" || from == "" || strings.ContainsAny(addr+from, "\r\n") {
		return nil
	}
	if parsed, err := mail.ParseAddress(from); err != nil || parsed.Address == "" {
		return nil
	}
	username := os.Getenv("MOVIRUNE_SMTP_USERNAME")
	password := os.Getenv("MOVIRUNE_SMTP_PASSWORD")
	if (username == "") != (password == "") {
		return nil
	}
	return &smtpRecoveryMailer{addr: addr, host: host, from: from, username: username, password: password}
}

func (m *smtpRecoveryMailer) Send(ctx context.Context, to, subject, body string) error {
	if strings.ContainsAny(to+subject, "\r\n") || !utf8.ValidString(to) || !utf8.ValidString(body) {
		return errors.New("invalid mail fields")
	}
	dialer := net.Dialer{Timeout: 10 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", m.addr)
	if err != nil {
		return err
	}
	deadline := time.Now().Add(20 * time.Second)
	if value, ok := ctx.Deadline(); ok && value.Before(deadline) {
		deadline = value
	}
	_ = conn.SetDeadline(deadline)
	client, err := smtp.NewClient(conn, m.host)
	if err != nil {
		conn.Close()
		return err
	}
	defer client.Close()
	if ok, _ := client.Extension("STARTTLS"); ok {
		if err = client.StartTLS(&tls.Config{ServerName: m.host, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	} else if m.host != "127.0.0.1" && m.host != "localhost" && m.host != "::1" {
		return errors.New("smtp starttls required")
	}
	if m.username != "" {
		host := m.host
		if err = client.Auth(smtp.PlainAuth("", m.username, m.password, host)); err != nil {
			return err
		}
	}
	if err = client.Mail(m.from); err != nil {
		return err
	}
	if err = client.Rcpt(to); err != nil {
		return err
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	var message bytes.Buffer
	message.WriteString("From: " + m.from + "\r\n")
	message.WriteString("To: " + to + "\r\n")
	message.WriteString("Subject: " + subject + "\r\n")
	message.WriteString("Date: " + time.Now().UTC().Format(time.RFC1123Z) + "\r\n")
	message.WriteString("MIME-Version: 1.0\r\n")
	message.WriteString("Content-Type: text/plain; charset=utf-8\r\n")
	message.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	message.WriteString(strings.ReplaceAll(body, "\n", "\r\n"))
	if _, err = writer.Write(message.Bytes()); err != nil {
		writer.Close()
		return err
	}
	if err = writer.Close(); err != nil {
		return err
	}
	return client.Quit()
}

func validRecoveryEmail(value string) (string, bool) {
	email := strings.ToLower(strings.TrimSpace(value))
	if email == "" || len(email) > 254 {
		return "", false
	}
	addr, err := mail.ParseAddress(email)
	return email, err == nil && addr.Address == email && !strings.ContainsAny(email, "\r\n")
}

func validRecoveryToken(value string) bool {
	if len(value) != 43 || strings.ContainsAny(value, "\r\n \t") {
		return false
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(value)
	return err == nil && len(raw) == 32
}

func (a *api) startPasswordRecovery(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct {
		Email string `json:"email"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	email, ok := validRecoveryEmail(b.Email)
	if !ok {
		return nil, bad
	}
	if !a.allow("recovery-start-ip:"+a.clientIP(r), 12) || !a.allow("recovery-start-target:"+string(hash(email)), 4) {
		return nil, busy
	}
	available := a.mailer != nil
	if !available {
		return map[string]any{"ok": true, "deliveryAvailable": false}, nil
	}
	secret := token()
	ctx := r.Context()
	var accountID string
	found := false
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM challenges WHERE expires_at<=now()`); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, `SELECT id::text FROM accounts WHERE email=$1`, email).Scan(&accountID)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		found = true
		_, err = tx.Exec(ctx, `INSERT INTO challenges(digest,account_id,purpose,expires_at)
VALUES($1,$2,'recover',now()+make_interval(secs=>$3))
ON CONFLICT(account_id,purpose) DO UPDATE SET digest=EXCLUDED.digest,expires_at=EXCLUDED.expires_at`,
			hash(secret), accountID, recoveryTTL.Seconds())
		return err
	})
	if err != nil {
		return nil, err
	}
	if found {
		deliveryCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		body := "A Movirune password reset was requested for this account.\n\nRecovery code: " + secret + "\n\nEnter this code in Movirune with a new password. The code expires in 30 minutes and can be used once. If you did not request this, ignore this message; your password is unchanged.\n"
		if err := a.mailer.Send(deliveryCtx, email, "Movirune password recovery", body); err != nil {
			// Never log the token, address or SMTP credentials.
			slog.Error("recovery mail delivery failed")
			_, _ = a.pool.Exec(context.Background(), `DELETE FROM challenges WHERE digest=$1`, hash(secret))
		}
	}
	return map[string]any{"ok": true, "deliveryAvailable": true}, nil
}

func (a *api) completePasswordRecovery(r *http.Request, _ db.AuthenticateRow) (any, error) {
	var b struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if decode(r, &b) != nil || !validRecoveryToken(b.Token) || len(b.Password) < 12 || len(b.Password) > 256 {
		return nil, bad
	}
	if !a.allow("recovery-complete-ip:"+a.clientIP(r), 12) || !a.allow("recovery-complete-token:"+string(hash(b.Token)), 8) {
		return nil, busy
	}
	if !a.admit(r) {
		return nil, busy
	}
	defer func() { <-a.slots }()
	next := derive(b.Password, random(16))
	ctx := r.Context()
	digest := hash(b.Token)
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var accountID string
		err := tx.QueryRow(ctx, `SELECT account_id::text FROM challenges
WHERE digest=$1 AND purpose='recover' AND expires_at>now() FOR UPDATE`, digest).Scan(&accountID)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{401, "invalid_token"}
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE accounts SET password_hash=$2 WHERE id=$1`, accountID, next)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return failure{401, "invalid_token"}
		}
		if _, err = tx.Exec(ctx, `DELETE FROM challenges WHERE digest=$1`, digest); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE sessions SET revoked=true WHERE account_id=$1`, accountID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

// Keep mime referenced for future HTML/multipart mail templates.
var _ = mime.ParseMediaType
