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

const (
	connectPresenceTimeout = 20 * time.Second
	connectControllerTTL   = 30 * time.Second
	connectCommandTTL      = 15 * time.Second
)

var connectUUIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
var connectErrorCode = regexp.MustCompile(`^[a-z][a-z0-9_]{1,39}$`)
var connectArtwork = regexp.MustCompile(`^https://image\.tmdb\.org/t/p/[A-Za-z0-9/_.-]{1,180}$`)

type connectCapabilities struct {
	Play            bool `json:"play"`
	Pause           bool `json:"pause"`
	Resume          bool `json:"resume"`
	Stop            bool `json:"stop"`
	Seek            bool `json:"seek"`
	Volume          bool `json:"volume"`
	Mute            bool `json:"mute"`
	NextEpisode     bool `json:"nextEpisode"`
	PreviousEpisode bool `json:"previousEpisode"`
	AudioTracks     bool `json:"audioTracks"`
	SubtitleTracks  bool `json:"subtitleTracks"`
	Handoff         bool `json:"handoff"`
}

func (c connectCapabilities) supports(command string) bool {
	switch command {
	case "play":
		return c.Play
	case "pause":
		return c.Pause
	case "resume":
		return c.Resume
	case "stop":
		return c.Stop
	case "seek":
		return c.Seek
	case "volume":
		return c.Volume
	case "mute":
		return c.Mute
	case "next_episode":
		return c.NextEpisode
	case "previous_episode":
		return c.PreviousEpisode
	case "audio_track":
		return c.AudioTracks
	case "subtitle_track":
		return c.SubtitleTracks
	default:
		return false
	}
}

type connectTrack struct {
	ID       int    `json:"id"`
	Label    string `json:"label"`
	Selected bool   `json:"selected,omitempty"`
}

type connectPlayback struct {
	Item           string         `json:"item,omitempty"`
	MediaType      string         `json:"mediaType,omitempty"`
	Title          string         `json:"title,omitempty"`
	Subtitle       string         `json:"subtitle,omitempty"`
	Season         *int           `json:"season,omitempty"`
	Episode        *int           `json:"episode,omitempty"`
	EpisodeTitle   string         `json:"episodeTitle,omitempty"`
	Poster         string         `json:"poster,omitempty"`
	Backdrop       string         `json:"backdrop,omitempty"`
	State          string         `json:"state"`
	Position       float64        `json:"position"`
	Duration       float64        `json:"duration"`
	Volume         float64        `json:"volume"`
	Muted          bool           `json:"muted"`
	AudioTracks    []connectTrack `json:"audioTracks,omitempty"`
	SubtitleTracks []connectTrack `json:"subtitleTracks,omitempty"`
}

func cleanConnectText(value string, maxRunes int) bool {
	if !utf8.ValidString(value) || utf8.RuneCountInString(value) > maxRunes {
		return false
	}
	return strings.IndexFunc(value, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Cf, r)
	}) < 0
}

func validConnectArtwork(value string) bool {
	return value == "" || (len(value) <= 240 && !strings.Contains(value, "..") && connectArtwork.MatchString(value))
}

func validConnectTracks(tracks []connectTrack, label string) bool {
	if len(tracks) > 64 {
		return false
	}
	seen := map[int]bool{}
	for _, track := range tracks {
		if track.ID < 0 || track.ID > 9999 || seen[track.ID] || strings.TrimSpace(track.Label) != track.Label || !cleanConnectText(track.Label, 80) {
			return false
		}
		seen[track.ID] = true
	}
	return true
}

func validateConnectPlayback(p connectPlayback) error {
	if !cleanConnectText(p.Item, 128) || !cleanConnectText(p.Title, 200) || !cleanConnectText(p.Subtitle, 160) || !cleanConnectText(p.EpisodeTitle, 200) || !cleanConnectText(p.State, 16) {
		return bad
	}
	if p.MediaType != "" && p.MediaType != "movie" && p.MediaType != "series" && p.MediaType != "episode" && p.MediaType != "live" {
		return bad
	}
	switch p.State {
	case "idle", "loading", "playing", "paused", "buffering", "ended", "error":
	default:
		return bad
	}
	if !validConnectArtwork(p.Poster) || !validConnectArtwork(p.Backdrop) {
		return bad
	}
	if math.IsNaN(p.Position) || math.IsInf(p.Position, 0) || math.IsNaN(p.Duration) || math.IsInf(p.Duration, 0) || math.IsNaN(p.Volume) || math.IsInf(p.Volume, 0) {
		return bad
	}
	if p.Position < 0 || p.Position > 31536000 || p.Duration < 0 || p.Duration > 31536000 || p.Volume < 0 || p.Volume > 1 {
		return bad
	}
	if p.Duration > 0 && p.Position > p.Duration+5 {
		return bad
	}
	if p.Season != nil && (*p.Season < 0 || *p.Season > 10000) || p.Episode != nil && (*p.Episode < 0 || *p.Episode > 10000) {
		return bad
	}
	if !validConnectTracks(p.AudioTracks, "audio") || !validConnectTracks(p.SubtitleTracks, "subtitle") {
		return bad
	}
	return nil
}

type connectCommandRequest struct {
	ID       string   `json:"id"`
	Sequence int64    `json:"sequence"`
	Type     string   `json:"type"`
	Position *float64 `json:"position,omitempty"`
	Volume   *float64 `json:"volume,omitempty"`
	Muted    *bool    `json:"muted,omitempty"`
	Track    *int     `json:"track,omitempty"`
}

type connectCommandPayload struct {
	Position *float64 `json:"position,omitempty"`
	Volume   *float64 `json:"volume,omitempty"`
	Muted    *bool    `json:"muted,omitempty"`
	Track    *int     `json:"track,omitempty"`
}

func validateConnectCommand(b connectCommandRequest) (connectCommandRequest, connectCommandPayload, []byte, error) {
	b.ID = strings.ToLower(b.ID)
	if !connectUUIDPattern.MatchString(b.ID) || b.Sequence < 1 || b.Sequence > 9007199254740991 {
		return b, connectCommandPayload{}, nil, bad
	}
	noPayload := b.Position == nil && b.Volume == nil && b.Muted == nil && b.Track == nil
	onlyPosition := b.Position != nil && b.Volume == nil && b.Muted == nil && b.Track == nil
	onlyVolume := b.Position == nil && b.Volume != nil && b.Muted == nil && b.Track == nil
	onlyMuted := b.Position == nil && b.Volume == nil && b.Muted != nil && b.Track == nil
	onlyTrack := b.Position == nil && b.Volume == nil && b.Muted == nil && b.Track != nil
	valid := false
	switch b.Type {
	case "play", "pause", "resume", "stop", "next_episode", "previous_episode":
		valid = noPayload
	case "seek":
		valid = onlyPosition
	case "volume":
		valid = onlyVolume
	case "mute":
		valid = onlyMuted
	case "audio_track", "subtitle_track":
		valid = onlyTrack
	}
	if !valid {
		return b, connectCommandPayload{}, nil, bad
	}
	payload := connectCommandPayload{Position: b.Position, Volume: b.Volume, Muted: b.Muted, Track: b.Track}
	if b.Position != nil && (math.IsNaN(*b.Position) || math.IsInf(*b.Position, 0) || *b.Position < 0 || *b.Position > 31536000) {
		return b, payload, nil, bad
	}
	if b.Volume != nil && (math.IsNaN(*b.Volume) || math.IsInf(*b.Volume, 0) || *b.Volume < 0 || *b.Volume > 1) {
		return b, payload, nil, bad
	}
	if b.Track != nil && (*b.Track < 0 || *b.Track > 9999) {
		return b, payload, nil, bad
	}
	canonical := struct {
		ID       string                `json:"id"`
		Sequence int64                 `json:"sequence"`
		Type     string                `json:"type"`
		Payload  connectCommandPayload `json:"payload"`
	}{b.ID, b.Sequence, b.Type, payload}
	raw, err := json.Marshal(canonical)
	if err != nil {
		return b, payload, nil, bad
	}
	return b, payload, raw, nil
}

func connectionControllerViews(ctx context.Context, q interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, deviceSession string) ([]map[string]any, error) {
	rows, err := q.Query(ctx, `SELECT s.id::text,s.device,c.attached_at,c.expires_at
FROM connect_controllers c JOIN sessions s ON s.id=c.controller_session_id
WHERE c.device_session_id=$1 AND c.expires_at>now() AND NOT s.revoked AND s.expires_at>now()
ORDER BY s.device,s.id LIMIT 8`, deviceSession)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []map[string]any{}
	for rows.Next() {
		var id, device string
		var attached, expires time.Time
		if err = rows.Scan(&id, &device, &attached, &expires); err != nil {
			return nil, err
		}
		result = append(result, map[string]any{"id": id, "device": device, "attachedAt": attached, "expiresAt": expires})
	}
	return result, rows.Err()
}

func checkConnectProfile(ctx context.Context, tx pgx.Tx, account, profileID, controllerSession string) error {
	if !connectUUIDPattern.MatchString(profileID) {
		return bad
	}
	var kind string
	var maxAge int
	var locked bool
	err := tx.QueryRow(ctx, `SELECT system_kind,max_age,pin_hash<>'' FROM profiles WHERE id::text=$1 AND account_id=$2`, profileID, account).Scan(&kind, &maxAge, &locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return missing
	}
	if err != nil {
		return err
	}
	if kind == "kids" || maxAge <= 12 {
		return failure{403, "profile_restricted"}
	}
	if locked {
		var allowed bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM profile_access WHERE account_id=$1 AND session_id::text=$2 AND profile_id::text=$3 AND expires_at>now())`, account, controllerSession, profileID).Scan(&allowed); err != nil {
			return err
		}
		if !allowed {
			return failure{403, "pin_required"}
		}
	}
	return nil
}

func (a *api) connectSettings(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct {
		RemoteEnabled *bool `json:"remoteEnabled"`
	}
	if decode(r, &b) != nil || b.RemoteEnabled == nil {
		return nil, bad
	}
	if !a.allow("connect-settings:"+u.Account, 30) {
		return nil, busy
	}
	ctx := r.Context()
	var updated time.Time
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `INSERT INTO connect_preferences(session_id,account_id,remote_enabled,updated_at)
VALUES($1,$2,$3,now())
ON CONFLICT(session_id) DO UPDATE SET remote_enabled=EXCLUDED.remote_enabled,updated_at=now()
RETURNING updated_at`, u.Session, u.Account, *b.RemoteEnabled).Scan(&updated); err != nil {
			return err
		}
		if !*b.RemoteEnabled {
			if _, err := tx.Exec(ctx, `DELETE FROM connect_controllers WHERE device_session_id=$1`, u.Session); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `UPDATE connect_commands SET status='cancelled',acked_at=now(),error='remote_disabled'
WHERE device_session_id=$1 AND status IN ('pending','delivered')`, u.Session)
			return err
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"remoteEnabled": *b.RemoteEnabled, "updatedAt": updated}, nil
}

func (a *api) connectPresence(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct {
		ProfileID    string              `json:"profileId,omitempty"`
		Capabilities connectCapabilities `json:"capabilities"`
		Playback     connectPlayback     `json:"playback"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	if b.ProfileID != "" && !connectUUIDPattern.MatchString(b.ProfileID) {
		return nil, bad
	}
	if err := validateConnectPlayback(b.Playback); err != nil {
		return nil, err
	}
	if !a.allow("connect-presence:"+u.Session, 120) {
		return nil, busy
	}
	caps, err := json.Marshal(b.Capabilities)
	if err != nil {
		return nil, err
	}
	playback, err := json.Marshal(b.Playback)
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	var remoteEnabled bool
	var controllers []map[string]any
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if b.ProfileID != "" {
			var exists bool
			if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM profiles WHERE id::text=$1 AND account_id=$2)`, b.ProfileID, u.Account).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				return missing
			}
		}
		var profile any
		if b.ProfileID != "" {
			profile = b.ProfileID
		}
		if _, err = tx.Exec(ctx, `INSERT INTO connect_presence(session_id,account_id,profile_id,capabilities,playback,last_seen_at,expires_at)
VALUES($1,$2,$3::uuid,$4::jsonb,$5::jsonb,now(),now()+make_interval(secs=>$6))
ON CONFLICT(session_id) DO UPDATE SET account_id=EXCLUDED.account_id,profile_id=EXCLUDED.profile_id,
 capabilities=EXCLUDED.capabilities,playback=EXCLUDED.playback,last_seen_at=now(),expires_at=EXCLUDED.expires_at`,
			u.Session, u.Account, profile, string(caps), string(playback), connectPresenceTimeout.Seconds()); err != nil {
			return err
		}
		if err = tx.QueryRow(ctx, `SELECT coalesce((SELECT remote_enabled FROM connect_preferences WHERE session_id=$1),false)`, u.Session).Scan(&remoteEnabled); err != nil {
			return err
		}
		controllers, err = connectionControllerViews(ctx, tx, u.Session)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"remoteEnabled":            remoteEnabled,
		"heartbeatIntervalSeconds": int(connectPresenceTimeout.Seconds()) / 4,
		"presenceTimeoutSeconds":   int(connectPresenceTimeout.Seconds()),
		"controllers":              controllers,
	}, nil
}

type connectDeviceView struct {
	ID                string              `json:"id"`
	Device            string              `json:"device"`
	IsCurrent         bool                `json:"isCurrent"`
	RemoteEnabled     bool                `json:"remoteEnabled"`
	Online            bool                `json:"online"`
	ProfileID         string              `json:"profileId,omitempty"`
	Capabilities      connectCapabilities `json:"capabilities"`
	Playback          *connectPlayback    `json:"playback,omitempty"`
	ActiveControllers int                 `json:"activeControllers"`
	LastSeenAt        *time.Time          `json:"lastSeenAt,omitempty"`
	PresenceExpiresAt *time.Time          `json:"presenceExpiresAt,omitempty"`
	SessionExpiresAt  time.Time           `json:"expiresAt"`
}

func (a *api) connectDevices(r *http.Request, u db.AuthenticateRow) (any, error) {
	if !a.allow("connect-devices:"+u.Account, 120) {
		return nil, busy
	}
	ctx := r.Context()
	rows, err := a.pool.Query(ctx, `SELECT s.id::text,s.device,s.expires_at,
 coalesce(p.remote_enabled,false),pr.session_id IS NOT NULL,
 coalesce(pr.profile_id::text,''),pr.capabilities,pr.playback,pr.last_seen_at,pr.expires_at,
 coalesce(pr.expires_at>now(),false),
 (SELECT count(*) FROM connect_controllers c WHERE c.device_session_id=s.id AND c.expires_at>now())::int
FROM sessions s
LEFT JOIN connect_preferences p ON p.session_id=s.id
LEFT JOIN connect_presence pr ON pr.session_id=s.id
WHERE s.account_id=$1 AND NOT s.revoked AND s.expires_at>now()
ORDER BY s.last_active_at DESC,s.id LIMIT 100`, u.Account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	devices := []connectDeviceView{}
	for rows.Next() {
		var d connectDeviceView
		var hasPresence, online bool
		var capsRaw, playbackRaw []byte
		var lastSeen, presenceExpires pgtype.Timestamptz
		if err = rows.Scan(&d.ID, &d.Device, &d.SessionExpiresAt, &d.RemoteEnabled, &hasPresence, &d.ProfileID, &capsRaw, &playbackRaw, &lastSeen, &presenceExpires, &online, &d.ActiveControllers); err != nil {
			return nil, err
		}
		d.IsCurrent = d.ID == u.Session
		playback := connectPlayback{}
		if hasPresence {
			if len(capsRaw) > 0 {
				if err = json.Unmarshal(capsRaw, &d.Capabilities); err != nil {
					return nil, err
				}
			}
			if len(playbackRaw) > 0 {
				if err = json.Unmarshal(playbackRaw, &playback); err != nil {
					return nil, err
				}
			}
			d.Playback = &playback
			if lastSeen.Valid {
				t := lastSeen.Time
				d.LastSeenAt = &t
			}
			if presenceExpires.Valid && online {
				t := presenceExpires.Time
				d.PresenceExpiresAt = &t
				d.Online = true
			}
		}
		devices = append(devices, d)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return map[string]any{"devices": devices, "serverTime": time.Now().UTC()}, nil
}

func (a *api) connectAttach(r *http.Request, u db.AuthenticateRow) (any, error) {
	target := strings.ToLower(r.PathValue("id"))
	if !connectUUIDPattern.MatchString(target) || target == u.Session {
		return nil, bad
	}
	if !a.allow("connect-attach:"+u.Account, 90) {
		return nil, busy
	}
	ctx := r.Context()
	var device connectDeviceView
	var nextSequence int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var deviceName string
		var sessionExpires time.Time
		err := tx.QueryRow(ctx, `SELECT device,expires_at FROM sessions WHERE id::text=$1 AND account_id=$2 AND NOT revoked AND expires_at>now() FOR UPDATE`, target, u.Account).Scan(&deviceName, &sessionExpires)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		var enabled bool
		err = tx.QueryRow(ctx, `SELECT remote_enabled FROM connect_preferences WHERE session_id::text=$1 AND account_id=$2 FOR UPDATE`, target, u.Account).Scan(&enabled)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && !enabled {
			return failure{403, "remote_disabled"}
		}
		if err != nil {
			return err
		}
		var profileID string
		var capabilitiesRaw, playbackRaw []byte
		err = tx.QueryRow(ctx, `SELECT coalesce(profile_id::text,''),capabilities,playback FROM connect_presence
WHERE session_id::text=$1 AND account_id=$2 AND expires_at>now()`, target, u.Account).Scan(&profileID, &capabilitiesRaw, &playbackRaw)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{409, "device_offline"}
		}
		if err != nil {
			return err
		}
		if err = checkConnectProfile(ctx, tx, u.Account, profileID, u.Session); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO connect_controllers(device_session_id,controller_session_id,account_id,attached_at,expires_at)
VALUES($1::uuid,$2,$3,now(),now()+make_interval(secs=>$4))
ON CONFLICT(device_session_id,controller_session_id) DO UPDATE SET attached_at=now(),expires_at=EXCLUDED.expires_at`,
			target, u.Session, u.Account, connectControllerTTL.Seconds()); err != nil {
			return err
		}
		if err = tx.QueryRow(ctx, `SELECT coalesce((SELECT last_sequence FROM connect_controller_sequences WHERE device_session_id=$1::uuid AND controller_session_id=$2),0)+1`, target, u.Session).Scan(&nextSequence); err != nil {
			return err
		}
		device = connectDeviceView{
			ID: target, Device: deviceName, RemoteEnabled: true, Online: true, ProfileID: profileID,
			SessionExpiresAt: sessionExpires,
		}
		if err = json.Unmarshal(capabilitiesRaw, &device.Capabilities); err != nil {
			return err
		}
		playback := connectPlayback{}
		if err = json.Unmarshal(playbackRaw, &playback); err != nil {
			return err
		}
		device.Playback = &playback
		controllers, err := connectionControllerViews(ctx, tx, target)
		if err != nil {
			return err
		}
		device.ActiveControllers = len(controllers)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"attached": true, "device": device, "nextSequence": nextSequence}, nil
}

func (a *api) connectDetach(r *http.Request, u db.AuthenticateRow) (any, error) {
	target := strings.ToLower(r.PathValue("id"))
	if !connectUUIDPattern.MatchString(target) {
		return nil, bad
	}
	_, err := a.pool.Exec(r.Context(), `DELETE FROM connect_controllers WHERE device_session_id::text=$1 AND controller_session_id=$2 AND account_id=$3`, target, u.Session, u.Account)
	return map[string]bool{"ok": true}, err
}

func connectCommandViewFromRow(row connectCommandStored) map[string]any {
	view := map[string]any{
		"id": row.ID, "sequence": row.Sequence, "type": row.Type, "status": row.Status,
		"createdAt": row.CreatedAt, "expiresAt": row.ExpiresAt,
	}
	payload := connectCommandPayload{}
	_ = json.Unmarshal(row.Payload, &payload)
	if payload.Position != nil {
		view["position"] = *payload.Position
	}
	if payload.Volume != nil {
		view["volume"] = *payload.Volume
	}
	if payload.Muted != nil {
		view["muted"] = *payload.Muted
	}
	if payload.Track != nil {
		view["track"] = *payload.Track
	}
	if row.Error != "" {
		view["error"] = row.Error
	}
	if row.DeliveredAt.Valid {
		view["deliveredAt"] = row.DeliveredAt.Time
	}
	if row.AckedAt.Valid {
		view["ackedAt"] = row.AckedAt.Time
	}
	return view
}

type connectCommandStored struct {
	ID          string
	Controller  string
	Device      string
	Sequence    int64
	Type        string
	Payload     []byte
	Digest      []byte
	Status      string
	Error       string
	CreatedAt   time.Time
	DeliveredAt pgtype.Timestamptz
	AckedAt     pgtype.Timestamptz
	ExpiresAt   time.Time
}

func (a *api) connectCommand(r *http.Request, u db.AuthenticateRow) (any, error) {
	target := strings.ToLower(r.PathValue("id"))
	if !connectUUIDPattern.MatchString(target) || target == u.Session {
		return nil, bad
	}
	var request connectCommandRequest
	if decode(r, &request) != nil {
		return nil, bad
	}
	request, payload, digestRaw, err := validateConnectCommand(request)
	if err != nil {
		return nil, err
	}
	if !a.allow("connect-command:"+u.Account, 240) || !a.allow("connect-command-session:"+u.Session, 120) {
		return nil, busy
	}
	digest := sha256.Sum256(digestRaw)
	payloadRaw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	var result connectCommandStored
	var duplicate bool
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var targetExists bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE id::text=$1 AND account_id=$2 AND NOT revoked AND expires_at>now())`, target, u.Account).Scan(&targetExists); err != nil {
			return err
		}
		if !targetExists {
			return failure{404, "not_found"}
		}
		var enabled bool
		err := tx.QueryRow(ctx, `SELECT remote_enabled FROM connect_preferences WHERE session_id::text=$1 AND account_id=$2 FOR UPDATE`, target, u.Account).Scan(&enabled)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && !enabled {
			return failure{403, "remote_disabled"}
		}
		if err != nil {
			return err
		}
		var attached bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM connect_controllers WHERE device_session_id::text=$1 AND controller_session_id=$2 AND account_id=$3 AND expires_at>now())`, target, u.Session, u.Account).Scan(&attached); err != nil {
			return err
		}
		if !attached {
			return failure{403, "not_attached"}
		}
		if _, err = tx.Exec(ctx, `UPDATE connect_controllers SET expires_at=now()+make_interval(secs=>$4) WHERE device_session_id::text=$1 AND controller_session_id=$2 AND account_id=$3`, target, u.Session, u.Account, connectControllerTTL.Seconds()); err != nil {
			return err
		}
		// Idempotent retry of the exact same controller command identifier.
		err = tx.QueryRow(ctx, `SELECT command_id,controller_session_id::text,sequence,type,payload,digest,status,coalesce(error,''),created_at,delivered_at,acked_at,expires_at
FROM connect_commands WHERE device_session_id::text=$1 AND command_id=$2`, target, request.ID).Scan(&result.ID, &result.Controller, &result.Sequence, &result.Type, &result.Payload, &result.Digest, &result.Status, &result.Error, &result.CreatedAt, &result.DeliveredAt, &result.AckedAt, &result.ExpiresAt)
		if err == nil {
			if result.Controller != u.Session || string(result.Digest) != string(digest[:]) {
				return conflict
			}
			duplicate = true
			if result.Status == "pending" || result.Status == "delivered" {
				if !result.ExpiresAt.After(time.Now()) {
					result.Status = "expired"
				}
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var profileID string
		var capsRaw []byte
		err = tx.QueryRow(ctx, `SELECT coalesce(profile_id::text,''),capabilities FROM connect_presence
WHERE session_id::text=$1 AND account_id=$2 AND expires_at>now()`, target, u.Account).Scan(&profileID, &capsRaw)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{409, "device_offline"}
		}
		if err != nil {
			return err
		}
		var capabilities connectCapabilities
		if err = json.Unmarshal(capsRaw, &capabilities); err != nil {
			return err
		}
		if err = checkConnectProfile(ctx, tx, u.Account, profileID, u.Session); err != nil {
			return err
		}
		if !capabilities.supports(request.Type) {
			return failure{409, "unsupported_command"}
		}
		var stale bool
		err = tx.QueryRow(ctx, `INSERT INTO connect_controller_sequences(device_session_id,controller_session_id,last_sequence,updated_at)
VALUES($1::uuid,$2,$3,now())
ON CONFLICT(device_session_id,controller_session_id) DO UPDATE SET last_sequence=EXCLUDED.last_sequence,updated_at=now()
WHERE connect_controller_sequences.last_sequence < EXCLUDED.last_sequence
RETURNING false`, target, u.Session, request.Sequence).Scan(&stale)
		if errors.Is(err, pgx.ErrNoRows) {
			return failure{409, "stale_command"}
		}
		if err != nil {
			return err
		}
		var pending int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM connect_commands WHERE device_session_id::text=$1 AND status IN ('pending','delivered')`, target).Scan(&pending); err != nil {
			return err
		}
		if pending >= 64 {
			return busy
		}
		if _, err = tx.Exec(ctx, `DELETE FROM connect_commands WHERE device_session_id::text=$1 AND expires_at < now() - interval '1 hour'`, target); err != nil {
			return err
		}
		err = tx.QueryRow(ctx, `INSERT INTO connect_commands(device_session_id,command_id,controller_session_id,account_id,sequence,type,payload,digest,status,created_at,expires_at)
VALUES($1::uuid,$2,$3,$4,$5,$6,$7::jsonb,$8,'pending',now(),now()+make_interval(secs=>$9))
RETURNING command_id,sequence,type,payload,status,created_at,expires_at`,
			target, request.ID, u.Session, u.Account, request.Sequence, request.Type, string(payloadRaw), digest[:], connectCommandTTL.Seconds()).Scan(&result.ID, &result.Sequence, &result.Type, &result.Payload, &result.Status, &result.CreatedAt, &result.ExpiresAt)
		if err != nil {
			return err
		}
		result.Controller = u.Session
		result.Digest = digest[:]
		return nil
	})
	if err != nil {
		return nil, err
	}
	view := connectCommandViewFromRow(result)
	view["idempotent"] = duplicate
	return view, nil
}

func (a *api) connectPoll(r *http.Request, u db.AuthenticateRow) (any, error) {
	if !a.allow("connect-poll:"+u.Session, 240) {
		return nil, busy
	}
	ctx := r.Context()
	commands := []map[string]any{}
	controllers := []map[string]any{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE connect_commands SET status='expired' WHERE device_session_id=$1 AND status IN ('pending','delivered') AND expires_at<=now()`, u.Session); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT command_id,sequence,type,payload,status,coalesce(error,''),created_at,delivered_at,acked_at,expires_at,controller_session_id::text
FROM connect_commands
WHERE device_session_id=$1 AND status='pending' AND expires_at>now()
ORDER BY created_at,sequence LIMIT 16 FOR UPDATE SKIP LOCKED`, u.Session)
		if err != nil {
			return err
		}
		stored := []connectCommandStored{}
		for rows.Next() {
			var row connectCommandStored
			if err = rows.Scan(&row.ID, &row.Sequence, &row.Type, &row.Payload, &row.Status, &row.Error, &row.CreatedAt, &row.DeliveredAt, &row.AckedAt, &row.ExpiresAt, &row.Controller); err != nil {
				rows.Close()
				return err
			}
			stored = append(stored, row)
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for i := range stored {
			row := &stored[i]
			row.Status = "delivered"
			if err = tx.QueryRow(ctx, `UPDATE connect_commands SET status='delivered',delivered_at=now()
WHERE device_session_id=$1 AND command_id=$2 RETURNING delivered_at`, u.Session, row.ID).Scan(&row.DeliveredAt); err != nil {
				return err
			}
			var controllerName string
			if err = tx.QueryRow(ctx, `SELECT device FROM sessions WHERE id::text=$1`, row.Controller).Scan(&controllerName); err != nil {
				return err
			}
			view := connectCommandViewFromRow(*row)
			view["controller"] = map[string]any{"id": row.Controller, "device": controllerName}
			commands = append(commands, view)
		}
		controllers, err = connectionControllerViews(ctx, tx, u.Session)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"commands": commands, "controllers": controllers}, nil
}

func (a *api) connectAck(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := strings.ToLower(r.PathValue("id"))
	if !connectUUIDPattern.MatchString(id) {
		return nil, bad
	}
	var b struct {
		Status string `json:"status"`
		Error  string `json:"error,omitempty"`
	}
	if decode(r, &b) != nil || (b.Status != "completed" && b.Status != "failed") {
		return nil, bad
	}
	if b.Status == "failed" {
		if !connectErrorCode.MatchString(b.Error) {
			return nil, bad
		}
	} else if b.Error != "" {
		return nil, bad
	}
	if !a.allow("connect-ack:"+u.Session, 240) {
		return nil, busy
	}
	ctx := r.Context()
	var status, code string
	var ackedAt pgtype.Timestamptz
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var current string
		var currentError string
		var expires time.Time
		var acked pgtype.Timestamptz
		err := tx.QueryRow(ctx, `SELECT status,coalesce(error,''),expires_at,acked_at FROM connect_commands
WHERE device_session_id=$1 AND command_id=$2 FOR UPDATE`, u.Session, id).Scan(&current, &currentError, &expires, &acked)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if current == "completed" || current == "failed" {
			if current == b.Status && currentError == b.Error {
				status, code, ackedAt = current, currentError, acked
				return nil
			}
			return conflict
		}
		if current == "expired" || current == "cancelled" || !expires.After(time.Now()) {
			return failure{409, "stale_command"}
		}
		err = tx.QueryRow(ctx, `UPDATE connect_commands SET status=$3,error=$4,acked_at=now()
WHERE device_session_id=$1 AND command_id=$2 RETURNING acked_at`, u.Session, id, b.Status, b.Error).Scan(&acked)
		if err != nil {
			return err
		}
		status, code, ackedAt = b.Status, b.Error, acked
		return nil
	})
	if err != nil {
		return nil, err
	}
	result := map[string]any{"id": id, "status": status}
	if code != "" {
		result["error"] = code
	}
	if ackedAt.Valid {
		result["ackedAt"] = ackedAt.Time
	}
	return result, nil
}

func (a *api) connectCommandStatus(r *http.Request, u db.AuthenticateRow) (any, error) {
	target := strings.ToLower(r.PathValue("id"))
	id := strings.ToLower(r.PathValue("command"))
	if !connectUUIDPattern.MatchString(target) || !connectUUIDPattern.MatchString(id) {
		return nil, bad
	}
	if !a.allow("connect-status:"+u.Account, 240) {
		return nil, busy
	}
	var row connectCommandStored
	var effective string
	err := a.pool.QueryRow(r.Context(), `SELECT command_id,controller_session_id::text,sequence,type,payload,digest,status,coalesce(error,''),created_at,delivered_at,acked_at,expires_at,
 CASE WHEN status IN ('pending','delivered') AND expires_at<=now() THEN 'expired' ELSE status END
FROM connect_commands WHERE device_session_id::text=$1 AND command_id=$2 AND account_id=$3 AND controller_session_id=$4`,
		target, id, u.Account, u.Session).Scan(&row.ID, &row.Controller, &row.Sequence, &row.Type, &row.Payload, &row.Digest, &row.Status, &row.Error, &row.CreatedAt, &row.DeliveredAt, &row.AckedAt, &row.ExpiresAt, &effective)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	row.Status = effective
	return connectCommandViewFromRow(row), nil
}
