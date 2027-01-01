package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type notificationPreferences struct {
	Enabled         bool `json:"enabled"`
	NewEpisodes     bool `json:"newEpisodes"`
	UpcomingMovies  bool `json:"upcomingMovies"`
	QuietStart      *int `json:"quietStart"`
	QuietEnd        *int `json:"quietEnd"`
	UTCOffsetMinute int  `json:"utcOffsetMinutes"`
}

type notificationPayload struct {
	MediaID     string `json:"mediaId"`
	Name        string `json:"name"`
	MediaType   string `json:"mediaType"`
	Poster      string `json:"poster,omitempty"`
	Backdrop    string `json:"backdrop,omitempty"`
	Season      int    `json:"season,omitempty"`
	Episode     int    `json:"episode,omitempty"`
	EpisodeName string `json:"episodeName,omitempty"`
	Date        string `json:"date,omitempty"`
}

type notificationItem struct {
	ID          string              `json:"id"`
	Kind        string              `json:"kind"`
	Item        string              `json:"item"`
	MediaID     string              `json:"mediaId"`
	ReleaseDate string              `json:"releaseDate"`
	Payload     notificationPayload `json:"payload"`
	CreatedAt   time.Time           `json:"createdAt"`
	Read        bool                `json:"read"`
}

type notificationsResponse struct {
	Notifications   []notificationItem      `json:"notifications"`
	Unread          int                     `json:"unread"`
	Preferences     notificationPreferences `json:"preferences"`
	Quiet           bool                    `json:"quiet"`
	ProfileRevision int64                   `json:"profileRevision"`
	Locale          string                  `json:"locale"`
	GeneratedAt     time.Time               `json:"generatedAt"`
}

func defaultNotificationPreferences() notificationPreferences {
	return notificationPreferences{Enabled: true, NewEpisodes: true, UpcomingMovies: true}
}

func loadNotificationPreferences(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, profileID string) (notificationPreferences, error) {
	prefs := defaultNotificationPreferences()
	var start, end int
	err := q.QueryRow(ctx, `SELECT enabled,new_episodes,upcoming_movies,coalesce(quiet_start,-1),coalesce(quiet_end,-1),utc_offset_minutes FROM notification_preferences WHERE profile_id=$1`, profileID).Scan(&prefs.Enabled, &prefs.NewEpisodes, &prefs.UpcomingMovies, &start, &end, &prefs.UTCOffsetMinute)
	if errors.Is(err, pgx.ErrNoRows) {
		return prefs, nil
	}
	if err != nil {
		return prefs, err
	}
	if start >= 0 && end >= 0 {
		prefs.QuietStart = &start
		prefs.QuietEnd = &end
	}
	return prefs, nil
}

func notificationQuiet(prefs notificationPreferences, now time.Time) bool {
	if prefs.QuietStart == nil || prefs.QuietEnd == nil || *prefs.QuietStart == *prefs.QuietEnd {
		return false
	}
	local := now.UTC().Add(time.Duration(prefs.UTCOffsetMinute) * time.Minute)
	hour := local.Hour()
	if *prefs.QuietStart < *prefs.QuietEnd {
		return hour >= *prefs.QuietStart && hour < *prefs.QuietEnd
	}
	return hour >= *prefs.QuietStart || hour < *prefs.QuietEnd
}

func (a *api) notificationPreferences(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	if r.Method == http.MethodGet {
		signals, err := a.loadProfileSignals(ctx, u, profileID)
		if err != nil {
			return nil, err
		}
		prefs, err := loadNotificationPreferences(ctx, a.pool, profileID)
		if err != nil {
			return nil, err
		}
		return map[string]any{"preferences": prefs, "revision": signals.Revision}, nil
	}
	var body struct {
		Enabled          bool `json:"enabled"`
		NewEpisodes      bool `json:"newEpisodes"`
		UpcomingMovies   bool `json:"upcomingMovies"`
		QuietStart       *int `json:"quietStart"`
		QuietEnd         *int `json:"quietEnd"`
		UTCOffsetMinutes int  `json:"utcOffsetMinutes"`
	}
	if decode(r, &body) != nil {
		return nil, bad
	}
	if (body.QuietStart == nil) != (body.QuietEnd == nil) {
		return nil, bad
	}
	if body.QuietStart != nil && (*body.QuietStart < 0 || *body.QuietStart > 23 || *body.QuietEnd < 0 || *body.QuietEnd > 23 || *body.QuietStart == *body.QuietEnd) {
		return nil, bad
	}
	if body.UTCOffsetMinutes < -840 || body.UTCOffsetMinutes > 840 {
		return nil, bad
	}
	if !a.allow("notifications:"+u.Account, 120) {
		return nil, busy
	}
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO notification_preferences(profile_id,enabled,new_episodes,upcoming_movies,quiet_start,quiet_end,utc_offset_minutes,updated_at)
VALUES($1,$2,$3,$4,$5,$6,$7,now())
ON CONFLICT(profile_id) DO UPDATE SET enabled=excluded.enabled,new_episodes=excluded.new_episodes,upcoming_movies=excluded.upcoming_movies,quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,utc_offset_minutes=excluded.utc_offset_minutes,updated_at=now()`, profileID, body.Enabled, body.NewEpisodes, body.UpcomingMovies, body.QuietStart, body.QuietEnd, body.UTCOffsetMinutes); err != nil {
			return err
		}
		return tx.QueryRow(ctx, "UPDATE profiles SET revision=revision+1 WHERE id=$1 AND account_id=$2 RETURNING revision", profileID, u.Account).Scan(&revision)
	})
	if err != nil {
		return nil, err
	}
	prefs := notificationPreferences{Enabled: body.Enabled, NewEpisodes: body.NewEpisodes, UpcomingMovies: body.UpcomingMovies, QuietStart: body.QuietStart, QuietEnd: body.QuietEnd, UTCOffsetMinute: body.UTCOffsetMinutes}
	return map[string]any{"preferences": prefs, "revision": revision}, nil
}

func notificationPayloadFor(event calendarEvent) notificationPayload {
	payload := notificationPayload{
		MediaID: event.Media.ID, Name: event.Media.Name,
		Poster: event.Media.Poster, Backdrop: event.Media.Backdrop,
		MediaType: "movie", Date: event.Date,
	}
	if event.Media.ID != "" && len(event.Media.ID) > 11 && event.Media.ID[:11] == "tmdb:movie:" {
		payload.MediaType = "movie"
	} else {
		payload.MediaType = "tv"
	}
	if event.Episode != nil {
		payload.Season = event.Episode.Season
		payload.Episode = event.Episode.Number
		payload.EpisodeName = event.Episode.Name
	}
	return payload
}

func (a *api) generateNotifications(ctx context.Context, hc *homeContext, prefs notificationPreferences, today time.Time) error {
	if !prefs.Enabled || !prefs.NewEpisodes && !prefs.UpcomingMovies || a.tmdb.token == "" {
		return nil
	}
	from := today.Format("2006-01-02")
	to := today.AddDate(0, 0, 90).Format("2006-01-02")
	events, err := a.buildCalendarEvents(ctx, hc, from, to)
	if err != nil {
		return err
	}
	for _, event := range events {
		if event.Date == "" || event.Date < from {
			continue
		}
		date, err := time.Parse("2006-01-02", event.Date)
		if err != nil {
			continue
		}
		days := int(date.Sub(time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)).Hours() / 24)
		if days < 0 {
			continue
		}
		kind := event.Kind
		switch event.Kind {
		case "new_episode", "season_premiere":
			if !prefs.NewEpisodes || days > 30 {
				continue
			}
		case "movie":
			if !prefs.UpcomingMovies || days > 60 {
				continue
			}
			kind = "upcoming_movie"
			if event.Source == "watchlist" {
				kind = "watchlist_release"
			}
		default:
			continue
		}
		payload, err := json.Marshal(notificationPayloadFor(event))
		if err != nil {
			continue
		}
		if _, err := a.pool.Exec(ctx, `INSERT INTO notifications(profile_id,kind,item,media_id,release_date,payload)
VALUES($1,$2,$3,$4,$5::date,$6::jsonb)
ON CONFLICT(profile_id,kind,item,release_date) DO NOTHING`, hc.ProfileID, kind, event.ID, event.Media.ID, event.Date, string(payload)); err != nil {
			return err
		}
	}
	return nil
}

func (a *api) notifications(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	signals, err := a.loadProfileSignals(ctx, u, profileID)
	if err != nil {
		return nil, err
	}
	if !a.allow("notifications:"+u.Account, 120) {
		return nil, busy
	}
	prefs, err := loadNotificationPreferences(ctx, a.pool, profileID)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	quiet := notificationQuiet(prefs, now)
	if prefs.Enabled && !quiet && a.tmdb.token != "" && (prefs.NewEpisodes || prefs.UpcomingMovies) {
		if !a.allow("tmdb", 600) {
			return nil, busy
		}
		language, err := normalizeQueryLanguage(r, "language", signals.Prefs.Language)
		if err != nil {
			return nil, err
		}
		locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
		if err != nil {
			return nil, err
		}
		hc, err := a.homeContext(ctx, signals, profileID, language, locale)
		if err != nil {
			return nil, err
		}
		if err := a.generateNotifications(ctx, hc, prefs, now); err != nil {
			return nil, err
		}
	}
	items := []notificationItem{}
	unread := 0
	rows, err := a.pool.Query(ctx, `SELECT id::text,kind,item,media_id,release_date::text,payload,created_at,(read_at IS NOT NULL)
FROM notifications WHERE profile_id=$1 AND dismissed_at IS NULL ORDER BY release_date ASC, created_at DESC LIMIT 100`, profileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item notificationItem
		var payload []byte
		if err := rows.Scan(&item.ID, &item.Kind, &item.Item, &item.MediaID, &item.ReleaseDate, &payload, &item.CreatedAt, &item.Read); err != nil {
			return nil, err
		}
		if json.Unmarshal(payload, &item.Payload) != nil {
			item.Payload = notificationPayload{MediaID: item.MediaID}
		}
		if !item.Read {
			unread++
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	locale, err := normalizeQueryLanguage(r, "locale", signals.InterfaceLanguage)
	if err != nil {
		return nil, err
	}
	return notificationsResponse{Notifications: items, Unread: unread, Preferences: prefs, Quiet: quiet, ProfileRevision: signals.Revision, Locale: locale, GeneratedAt: now}, nil
}

var notificationIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func (a *api) notificationAction(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	id := r.PathValue("id")
	if !notificationIDPattern.MatchString(id) {
		return nil, bad
	}
	var body struct {
		Action string `json:"action"`
	}
	if decode(r, &body) != nil || (body.Action != "read" && body.Action != "unread" && body.Action != "dismiss") {
		return nil, bad
	}
	if !a.allow("notifications:"+u.Account, 120) {
		return nil, busy
	}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		query := ""
		switch body.Action {
		case "read":
			query = "UPDATE notifications SET read_at=now() WHERE profile_id=$1 AND id::text=$2"
		case "unread":
			query = "UPDATE notifications SET read_at=NULL WHERE profile_id=$1 AND id::text=$2"
		case "dismiss":
			query = "UPDATE notifications SET dismissed_at=now(), read_at=coalesce(read_at,now()) WHERE profile_id=$1 AND id::text=$2"
		}
		tag, err := tx.Exec(ctx, query, profileID, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return missing
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) notificationReadAll(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	if !a.allow("notifications:"+u.Account, 120) {
		return nil, busy
	}
	var read int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, "UPDATE notifications SET read_at=now() WHERE profile_id=$1 AND read_at IS NULL AND dismissed_at IS NULL", profileID)
		if err != nil {
			return err
		}
		read = tag.RowsAffected()
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "read": read}, nil
}
