package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

const handoffTTL = 60 * time.Second

var handoffItemPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$`)
var handoffLanguagePattern = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`)

type handoffPreferences struct {
	AudioLanguage    string   `json:"audioLanguage,omitempty"`
	SubtitleLanguage string   `json:"subtitleLanguage,omitempty"`
	AudioTrack       *int     `json:"audioTrack,omitempty"`
	SubtitleTrack    *int     `json:"subtitleTrack,omitempty"`
	PlaybackRate     *float64 `json:"playbackRate,omitempty"`
}

type handoffIntent struct {
	Item        string              `json:"item"`
	MediaType   string              `json:"mediaType"`
	Season      *int                `json:"season,omitempty"`
	Episode     *int                `json:"episode,omitempty"`
	Position    float64             `json:"position"`
	Duration    *float64            `json:"duration,omitempty"`
	Confirmed   bool                `json:"confirmed"`
	Preferences *handoffPreferences `json:"preferences,omitempty"`
}

type handoffCreateRequest struct {
	ID              string        `json:"id"`
	TargetSessionID string        `json:"targetSessionId"`
	SourceSessionID string        `json:"sourceSessionId"`
	ProfileID       string        `json:"profileId"`
	Intent          handoffIntent `json:"intent"`
}

func validateHandoffIntent(intent handoffIntent) (handoffIntent, error) {
	if !handoffItemPattern.MatchString(intent.Item) || !utf8.ValidString(intent.Item) {
		return intent, bad
	}
	if intent.MediaType != "movie" && intent.MediaType != "series" && intent.MediaType != "episode" {
		return intent, bad
	}
	if intent.Confirmed != true {
		return intent, bad
	}
	if intent.MediaType == "episode" {
		if intent.Season == nil || intent.Episode == nil || *intent.Season < 0 || *intent.Season > 10000 || *intent.Episode < 0 || *intent.Episode > 10000 {
			return intent, bad
		}
	} else if intent.Season != nil || intent.Episode != nil {
		return intent, bad
	}
	if math.IsNaN(intent.Position) || math.IsInf(intent.Position, 0) || intent.Position < 0 || intent.Position > 31536000 {
		return intent, bad
	}
	if intent.Duration != nil {
		if math.IsNaN(*intent.Duration) || math.IsInf(*intent.Duration, 0) || *intent.Duration < 0 || *intent.Duration > 31536000 {
			return intent, bad
		}
		if *intent.Duration > 0 && intent.Position > *intent.Duration+5 {
			return intent, bad
		}
	}
	if intent.Preferences != nil {
		prefs := intent.Preferences
		if prefs.AudioLanguage != "" && !handoffLanguagePattern.MatchString(prefs.AudioLanguage) {
			return intent, bad
		}
		if prefs.SubtitleLanguage != "" && prefs.SubtitleLanguage != "off" && !handoffLanguagePattern.MatchString(prefs.SubtitleLanguage) {
			return intent, bad
		}
		if prefs.AudioTrack != nil && (*prefs.AudioTrack < 0 || *prefs.AudioTrack > 9999) {
			return intent, bad
		}
		if prefs.SubtitleTrack != nil && (*prefs.SubtitleTrack < 0 || *prefs.SubtitleTrack > 9999) {
			return intent, bad
		}
		if prefs.PlaybackRate != nil {
			if math.IsNaN(*prefs.PlaybackRate) || math.IsInf(*prefs.PlaybackRate, 0) || *prefs.PlaybackRate < 0.25 || *prefs.PlaybackRate > 4 {
				return intent, bad
			}
		}
	}
	return intent, nil
}

type handoffStored struct {
	ID              string
	AccountID       string
	Initiator       string
	Source          string
	Target          string
	ProfileID       string
	Intent          handoffIntent
	Digest          []byte
	Status          string
	EffectiveStatus string
	Error           string
	TargetRevision  *int64
	CreatedAt       time.Time
	UpdatedAt       time.Time
	RespondedAt     pgtype.Timestamptz
	StartedAt       pgtype.Timestamptz
	ExpiresAt       time.Time
	SourceDevice    string
	TargetDevice    string
}

type handoffView struct {
	ID                 string        `json:"id"`
	Status             string        `json:"status"`
	Error              string        `json:"error,omitempty"`
	InitiatorSession   string        `json:"initiatorSessionId"`
	SourceSessionID    string        `json:"sourceSessionId"`
	SourceDevice       string        `json:"sourceDevice"`
	TargetSessionID    string        `json:"targetSessionId"`
	TargetDevice       string        `json:"targetDevice"`
	ProfileID          string        `json:"profileId"`
	Intent             handoffIntent `json:"intent"`
	CheckpointRevision *int64        `json:"checkpointRevision,omitempty"`
	CreatedAt          time.Time     `json:"createdAt"`
	UpdatedAt          time.Time     `json:"updatedAt"`
	RespondedAt        *time.Time    `json:"respondedAt,omitempty"`
	StartedAt          *time.Time    `json:"startedAt,omitempty"`
	ExpiresAt          time.Time     `json:"expiresAt"`
}

func (row handoffStored) view() handoffView {
	status := row.EffectiveStatus
	if status == "" {
		status = row.Status
	}
	view := handoffView{
		ID: row.ID, Status: status, Error: row.Error, InitiatorSession: row.Initiator,
		SourceSessionID: row.Source, SourceDevice: row.SourceDevice,
		TargetSessionID: row.Target, TargetDevice: row.TargetDevice,
		ProfileID: row.ProfileID, Intent: row.Intent, CheckpointRevision: row.TargetRevision,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt, ExpiresAt: row.ExpiresAt,
	}
	if row.RespondedAt.Valid {
		t := row.RespondedAt.Time
		view.RespondedAt = &t
	}
	if row.StartedAt.Valid {
		t := row.StartedAt.Time
		view.StartedAt = &t
	}
	return view
}

const handoffSelect = `SELECT h.id,h.account_id::text,h.initiator_session_id::text,h.source_session_id::text,h.target_session_id::text,
h.profile_id::text,h.intent,h.digest,h.status,coalesce(h.error,''),h.target_checkpoint_revision,
h.created_at,h.updated_at,h.responded_at,h.started_at,h.expires_at,
ss.device,ts.device,
CASE WHEN h.status IN ('pending','accepted') AND h.expires_at<=now() THEN 'expired' ELSE h.status END
FROM connect_handoffs h
JOIN sessions ss ON ss.id=h.source_session_id
JOIN sessions ts ON ts.id=h.target_session_id`

func scanHandoff(row pgx.Row) (handoffStored, error) {
	var stored handoffStored
	var intentRaw []byte
	var revision pgtype.Int8
	err := row.Scan(&stored.ID, &stored.AccountID, &stored.Initiator, &stored.Source, &stored.Target,
		&stored.ProfileID, &intentRaw, &stored.Digest, &stored.Status, &stored.Error, &revision,
		&stored.CreatedAt, &stored.UpdatedAt, &stored.RespondedAt, &stored.StartedAt, &stored.ExpiresAt,
		&stored.SourceDevice, &stored.TargetDevice, &stored.EffectiveStatus)
	if err != nil {
		return stored, err
	}
	if err = json.Unmarshal(intentRaw, &stored.Intent); err != nil {
		return stored, err
	}
	if revision.Valid {
		value := revision.Int64
		stored.TargetRevision = &value
	}
	return stored, nil
}

func loadHandoff(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, where string, args ...any) (handoffStored, error) {
	row, err := scanHandoff(q.QueryRow(ctx, handoffSelect+" "+where, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return handoffStored{}, missing
	}
	return row, err
}

func (a *api) createHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b handoffCreateRequest
	if decode(r, &b) != nil {
		return nil, bad
	}
	b.ID = strings.ToLower(b.ID)
	b.TargetSessionID = strings.ToLower(b.TargetSessionID)
	b.SourceSessionID = strings.ToLower(b.SourceSessionID)
	b.ProfileID = strings.ToLower(b.ProfileID)
	if !notificationIDPattern.MatchString(b.ID) || !notificationIDPattern.MatchString(b.TargetSessionID) || !notificationIDPattern.MatchString(b.SourceSessionID) || !notificationIDPattern.MatchString(b.ProfileID) || b.TargetSessionID == b.SourceSessionID {
		return nil, bad
	}
	intent, err := validateHandoffIntent(b.Intent)
	if err != nil {
		return nil, err
	}
	b.Intent = intent
	if !a.allow("handoff-create:"+u.Account, 30) {
		return nil, busy
	}
	canonical, err := json.Marshal(struct {
		ID      string        `json:"id"`
		Target  string        `json:"targetSessionId"`
		Source  string        `json:"sourceSessionId"`
		Profile string        `json:"profileId"`
		Intent  handoffIntent `json:"intent"`
	}{b.ID, b.TargetSessionID, b.SourceSessionID, b.ProfileID, b.Intent})
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(canonical)
	intentRaw, err := json.Marshal(b.Intent)
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	var result handoffStored
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, "handoff:"+b.ID); err != nil {
			return err
		}
		var existingAccount string
		var existingDigest []byte
		err := tx.QueryRow(ctx, `SELECT account_id::text,digest FROM connect_handoffs WHERE id=$1`, b.ID).Scan(&existingAccount, &existingDigest)
		if err == nil {
			if existingAccount != u.Account || string(existingDigest) != string(digest[:]) {
				return conflict
			}
			result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", b.ID))
			return err
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		for _, sessionID := range []string{b.SourceSessionID, b.TargetSessionID} {
			var exists bool
			if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE id::text=$1 AND account_id=$2 AND NOT revoked AND expires_at>now())`, sessionID, u.Account).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				return missing
			}
		}
		var sourceProfile string
		var sourcePlaybackRaw []byte
		err = tx.QueryRow(ctx, `SELECT coalesce(profile_id::text,''),playback FROM connect_presence
WHERE session_id::text=$1 AND account_id=$2 AND expires_at>now()`, b.SourceSessionID, u.Account).Scan(&sourceProfile, &sourcePlaybackRaw)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{409, "source_offline"}
		}
		if err != nil {
			return err
		}
		var sourcePlayback connectPlayback
		if err = json.Unmarshal(sourcePlaybackRaw, &sourcePlayback); err != nil {
			return err
		}
		if sourceProfile == "" {
			return failure{409, "no_active_profile"}
		}
		if sourceProfile != b.ProfileID {
			return failure{409, "profile_mismatch"}
		}
		switch sourcePlayback.State {
		case "playing", "paused", "buffering", "loading":
		default:
			return failure{409, "source_not_playing"}
		}
		if sourcePlayback.Item != b.Intent.Item {
			return failure{409, "source_not_playing"}
		}
		if sourcePlayback.MediaType != "" && sourcePlayback.MediaType != b.Intent.MediaType {
			return failure{409, "source_not_playing"}
		}
		if math.Abs(sourcePlayback.Position-b.Intent.Position) > 120 {
			return failure{409, "stale_handoff"}
		}
		var profileKind string
		var profileAge int
		if err = tx.QueryRow(ctx, `SELECT system_kind,max_age FROM profiles WHERE id::text=$1 AND account_id=$2`, b.ProfileID, u.Account).Scan(&profileKind, &profileAge); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return missing
			}
			return err
		}
		if profileKind == "kids" || profileAge <= 12 {
			return failure{403, "profile_restricted"}
		}
		var targetCapsRaw []byte
		err = tx.QueryRow(ctx, `SELECT capabilities FROM connect_presence
WHERE session_id::text=$1 AND account_id=$2 AND expires_at>now()`, b.TargetSessionID, u.Account).Scan(&targetCapsRaw)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{409, "device_offline"}
		}
		if err != nil {
			return err
		}
		var caps connectCapabilities
		if err = json.Unmarshal(targetCapsRaw, &caps); err != nil {
			return err
		}
		if !caps.Handoff {
			return failure{409, "device_incompatible"}
		}
		if _, err = tx.Exec(ctx, `DELETE FROM connect_handoffs WHERE expires_at < now() - interval '1 day'`); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO connect_handoffs(id,account_id,initiator_session_id,source_session_id,target_session_id,profile_id,intent,digest,expires_at)
VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,now()+make_interval(secs=>$9))`, b.ID, u.Account, u.Session, b.SourceSessionID, b.TargetSessionID, b.ProfileID, string(intentRaw), digest[:], handoffTTL.Seconds()); err != nil {
			return err
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", b.ID))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}

func (a *api) pollHandoffs(r *http.Request, u db.AuthenticateRow) (any, error) {
	if !a.allow("handoff-poll:"+u.Session, 240) {
		return nil, busy
	}
	ctx := r.Context()
	incoming := []handoffView{}
	outgoing := []handoffView{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE connect_handoffs SET status='expired',updated_at=now()
WHERE status IN ('pending','accepted') AND expires_at<=now() AND (target_session_id=$1 OR source_session_id=$1)`, u.Session); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, handoffSelect+` WHERE h.target_session_id=$1 AND h.status='pending' AND h.expires_at>now()
ORDER BY h.created_at LIMIT 10`, u.Session)
		if err != nil {
			return err
		}
		for rows.Next() {
			row, err := scanHandoff(rows)
			if err != nil {
				rows.Close()
				return err
			}
			incoming = append(incoming, row.view())
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		outRows, err := tx.Query(ctx, handoffSelect+` WHERE h.source_session_id=$1 AND h.created_at > now() - interval '10 minutes'
ORDER BY h.updated_at DESC LIMIT 10`, u.Session)
		if err != nil {
			return err
		}
		for outRows.Next() {
			row, err := scanHandoff(outRows)
			if err != nil {
				outRows.Close()
				return err
			}
			outgoing = append(outgoing, row.view())
		}
		if err = outRows.Err(); err != nil {
			outRows.Close()
			return err
		}
		outRows.Close()
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"incoming": incoming, "outgoing": outgoing}, nil
}

func (a *api) handoffStatus(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	row, err := loadHandoff(r.Context(), a.pool, `WHERE h.id=$1 AND h.account_id=$2 AND $3 IN (h.initiator_session_id,h.source_session_id,h.target_session_id)`, id, u.Account, u.Session)
	if err != nil {
		return nil, err
	}
	return row.view(), nil
}

func (a *api) acceptHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct{}
	if decode(r, &b) != nil {
		return nil, bad
	}
	if !a.allow("handoff-action:"+u.Account, 120) {
		return nil, busy
	}
	ctx := r.Context()
	var result handoffStored
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var status, profileID string
		var expires time.Time
		err := tx.QueryRow(ctx, `SELECT status,profile_id::text,expires_at FROM connect_handoffs
WHERE id=$1 AND account_id=$2 AND target_session_id=$3 FOR UPDATE`, id, u.Account, u.Session).Scan(&status, &profileID, &expires)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if status == "accepted" {
			result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
			return err
		}
		if status != "pending" {
			return failure{409, "handoff_unavailable"}
		}
		if !expires.After(time.Now()) {
			return failure{409, "handoff_expired"}
		}
		if err = checkConnectProfile(ctx, tx, u.Account, profileID, u.Session); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `UPDATE connect_handoffs SET status='accepted',responded_at=now(),updated_at=now(),expires_at=now()+make_interval(secs=>$2) WHERE id=$1`, id, handoffTTL.Seconds()); err != nil {
			return err
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}

func handoffReason(raw string, fallback string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return fallback, true
	}
	if len(raw) > 39 || !connectErrorCode.MatchString(raw) || strings.IndexFunc(raw, unicode.IsControl) >= 0 {
		return "", false
	}
	return raw, true
}

func (a *api) rejectHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct {
		Reason string `json:"reason,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	reason, ok := handoffReason(b.Reason, "rejected")
	if !ok {
		return nil, bad
	}
	ctx := r.Context()
	var result handoffStored
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var status string
		err := tx.QueryRow(ctx, `SELECT status FROM connect_handoffs WHERE id=$1 AND account_id=$2 AND target_session_id=$3 FOR UPDATE`, id, u.Account, u.Session).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if status == "pending" || status == "accepted" {
			if _, err = tx.Exec(ctx, `UPDATE connect_handoffs SET status='rejected',error=$2,responded_at=coalesce(responded_at,now()),updated_at=now() WHERE id=$1`, id, reason); err != nil {
				return err
			}
		} else if status != "rejected" {
			return failure{409, "handoff_unavailable"}
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}

func (a *api) startHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct {
		CheckpointRevision *int64 `json:"checkpointRevision,omitempty"`
	}
	if decode(r, &b) != nil || (b.CheckpointRevision != nil && (*b.CheckpointRevision < 0 || *b.CheckpointRevision > 9007199254740991)) {
		return nil, bad
	}
	ctx := r.Context()
	var result handoffStored
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var status string
		var expires time.Time
		err := tx.QueryRow(ctx, `SELECT status,expires_at FROM connect_handoffs WHERE id=$1 AND account_id=$2 AND target_session_id=$3 FOR UPDATE`, id, u.Account, u.Session).Scan(&status, &expires)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if status == "started" {
			result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
			return err
		}
		if status != "accepted" {
			return failure{409, "handoff_not_accepted"}
		}
		if !expires.After(time.Now()) {
			return failure{409, "handoff_expired"}
		}
		if _, err = tx.Exec(ctx, `UPDATE connect_handoffs SET status='started',started_at=now(),updated_at=now(),target_checkpoint_revision=coalesce($2,target_checkpoint_revision) WHERE id=$1`, id, b.CheckpointRevision); err != nil {
			return err
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}

func (a *api) failHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct {
		Reason string `json:"reason"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	reason, ok := handoffReason(b.Reason, "")
	if !ok || reason == "" {
		return nil, bad
	}
	ctx := r.Context()
	var result handoffStored
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var status string
		err := tx.QueryRow(ctx, `SELECT status FROM connect_handoffs WHERE id=$1 AND account_id=$2 AND target_session_id=$3 FOR UPDATE`, id, u.Account, u.Session).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if status == "pending" || status == "accepted" {
			if _, err = tx.Exec(ctx, `UPDATE connect_handoffs SET status='failed',error=$2,responded_at=coalesce(responded_at,now()),updated_at=now() WHERE id=$1`, id, reason); err != nil {
				return err
			}
		} else if status != "failed" {
			return failure{409, "handoff_unavailable"}
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}

func (a *api) cancelHandoff(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct{}
	if decode(r, &b) != nil {
		return nil, bad
	}
	ctx := r.Context()
	var result handoffStored
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var status, initiator, source string
		err := tx.QueryRow(ctx, `SELECT status,initiator_session_id::text,source_session_id::text FROM connect_handoffs
WHERE id=$1 AND account_id=$2 FOR UPDATE`, id, u.Account).Scan(&status, &initiator, &source)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if u.Session != initiator && u.Session != source {
			return missing
		}
		if status == "pending" || status == "accepted" {
			if _, err = tx.Exec(ctx, `UPDATE connect_handoffs SET status='cancelled',error='cancelled',updated_at=now() WHERE id=$1`, id); err != nil {
				return err
			}
		} else if status != "cancelled" {
			return failure{409, "handoff_unavailable"}
		}
		result, err = scanHandoff(tx.QueryRow(ctx, handoffSelect+" WHERE h.id=$1", id))
		return err
	})
	if err != nil {
		return nil, err
	}
	return result.view(), nil
}
