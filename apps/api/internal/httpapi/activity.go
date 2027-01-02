package httpapi

import (
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

const maxActivitySeconds = 172800

var activityMediaKind = regexp.MustCompile(`^[a-z]{1,16}$`)

type activityItem struct {
	Item          string    `json:"item"`
	MediaKind     string    `json:"mediaKind"`
	Seconds       int64     `json:"seconds"`
	WeekSeconds   int64     `json:"weekSeconds"`
	MonthSeconds  int64     `json:"monthSeconds"`
	YearSeconds   int64     `json:"yearSeconds"`
	YearCompleted int       `json:"yearCompletedSessions"`
	Completed     int       `json:"completedSessions"`
	LatestStarted time.Time `json:"latestStartedAt"`
}

type activityMonth struct {
	Month   string `json:"month"`
	Seconds int64  `json:"seconds"`
}

type activityWindow struct {
	WeekStart  time.Time
	MonthStart time.Time
	YearStart  time.Time
}

func activityWindowFor(now time.Time, offsetMinutes int) activityWindow {
	shift := time.Duration(offsetMinutes) * time.Minute
	local := now.UTC().Add(shift)
	weekday := (int(local.Weekday()) + 6) % 7
	weekLocal := time.Date(local.Year(), local.Month(), local.Day()-weekday, 0, 0, 0, 0, time.UTC)
	monthLocal := time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, time.UTC)
	yearLocal := time.Date(local.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
	return activityWindow{WeekStart: weekLocal.Add(-shift), MonthStart: monthLocal.Add(-shift), YearStart: yearLocal.Add(-shift)}
}

func validActivityPayload(sessionKey, item, kind string, watched, duration int, completed bool) bool {
	if !notificationIDPattern.MatchString(sessionKey) || !keyPattern.MatchString(item) || !activityMediaKind.MatchString(kind) {
		return false
	}
	if watched < 0 || watched > maxActivitySeconds || duration < 0 || duration > maxActivitySeconds {
		return false
	}
	if duration > 0 && watched > duration {
		return false
	}
	if completed && watched == 0 && duration == 0 {
		return false
	}
	return true
}

func (a *api) recordActivity(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct {
		SessionKey     string `json:"sessionKey"`
		Item           string `json:"item"`
		MediaKind      string `json:"mediaKind"`
		WatchedSeconds int    `json:"watchedSeconds"`
		Duration       int    `json:"duration"`
		Completed      bool   `json:"completed"`
	}
	if decode(r, &b) != nil || !validActivityPayload(b.SessionKey, b.Item, b.MediaKind, b.WatchedSeconds, b.Duration, b.Completed) {
		return nil, bad
	}
	if !a.allow("activity:"+u.Account, 180) {
		return nil, busy
	}
	ctx := r.Context()
	profileID := r.PathValue("profile")
	recorded := false
	var watched int
	var completed bool
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		var enabled bool
		if err := tx.QueryRow(ctx, `SELECT activity_enabled FROM profiles WHERE id=$1 AND account_id=$2`, profileID, u.Account).Scan(&enabled); err != nil {
			return err
		}
		if !enabled {
			return nil
		}
		recorded = true
		return tx.QueryRow(ctx, `INSERT INTO viewing_activity(profile_id,account_id,session_key,item,media_kind,started_at,last_seen_at,ended_at,duration_seconds,watched_seconds,completed)
VALUES($1,$2,$3::uuid,$4,$5,now(),now(),CASE WHEN $8 THEN now() ELSE NULL END,$6,$7,$8)
ON CONFLICT(profile_id,session_key) DO UPDATE SET
 last_seen_at=now(),
 item=EXCLUDED.item,
 media_kind=EXCLUDED.media_kind,
 duration_seconds=GREATEST(viewing_activity.duration_seconds,EXCLUDED.duration_seconds),
 watched_seconds=CASE WHEN GREATEST(viewing_activity.duration_seconds,EXCLUDED.duration_seconds)>0
  THEN LEAST(GREATEST(viewing_activity.watched_seconds,EXCLUDED.watched_seconds),GREATEST(viewing_activity.duration_seconds,EXCLUDED.duration_seconds))
  ELSE GREATEST(viewing_activity.watched_seconds,EXCLUDED.watched_seconds) END,
 completed=viewing_activity.completed OR EXCLUDED.completed,
 ended_at=COALESCE(viewing_activity.ended_at,CASE WHEN EXCLUDED.completed THEN now() ELSE NULL END)
RETURNING watched_seconds,completed`, profileID, u.Account, b.SessionKey, b.Item, b.MediaKind, b.Duration, b.WatchedSeconds, b.Completed).Scan(&watched, &completed)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"recorded": recorded, "watchedSeconds": watched, "completed": completed}, nil
}

func (a *api) activitySummary(r *http.Request, u db.AuthenticateRow) (any, error) {
	offset := 0
	if raw := r.URL.Query().Get("timezoneOffsetMinutes"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < -840 || parsed > 840 {
			return nil, bad
		}
		offset = parsed
	}
	window := activityWindowFor(time.Now(), offset)
	ctx := r.Context()
	profileID := r.PathValue("profile")
	var total, week, month, year int64
	var sessions, completedSessions, yearSessions, yearCompletedSessions int64
	var enabled bool
	items := []activityItem{}
	months := []activityMonth{}
	streakDays, currentStreakDays := 0, 0
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT activity_enabled FROM profiles WHERE id=$1 AND account_id=$2`, profileID, u.Account).Scan(&enabled); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT
 COALESCE(SUM(watched_seconds),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $2),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $3),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $4),0),
 COUNT(*),
 COUNT(*) FILTER (WHERE completed),
 COUNT(*) FILTER (WHERE started_at >= $4),
 COUNT(*) FILTER (WHERE started_at >= $4 AND completed)
 FROM viewing_activity WHERE profile_id=$1`, profileID, window.WeekStart, window.MonthStart, window.YearStart).Scan(&total, &week, &month, &year, &sessions, &completedSessions, &yearSessions, &yearCompletedSessions); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT item,media_kind,
 COALESCE(SUM(watched_seconds),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $2),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $3),0),
 COALESCE(SUM(watched_seconds) FILTER (WHERE started_at >= $4),0),
 COUNT(*) FILTER (WHERE started_at >= $4 AND completed),
 COUNT(*) FILTER (WHERE completed),
 MAX(started_at)
 FROM viewing_activity WHERE profile_id=$1 GROUP BY item,media_kind ORDER BY SUM(watched_seconds) DESC, item LIMIT 120`, profileID, window.WeekStart, window.MonthStart, window.YearStart)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			item := activityItem{}
			if err := rows.Scan(&item.Item, &item.MediaKind, &item.Seconds, &item.WeekSeconds, &item.MonthSeconds, &item.YearSeconds, &item.YearCompleted, &item.Completed, &item.LatestStarted); err != nil {
				return err
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		monthRows, err := tx.Query(ctx, `SELECT to_char(date_trunc('month', started_at + make_interval(mins => $2)), 'YYYY-MM'), COALESCE(SUM(watched_seconds),0)::bigint
 FROM viewing_activity WHERE profile_id=$1 GROUP BY 1 ORDER BY 1 DESC LIMIT 120`, profileID, offset)
		if err != nil {
			return err
		}
		defer monthRows.Close()
		for monthRows.Next() {
			row := activityMonth{}
			if err := monthRows.Scan(&row.Month, &row.Seconds); err != nil {
				return err
			}
			if row.Seconds > 0 {
				months = append(months, row)
			}
		}
		if err := monthRows.Err(); err != nil {
			return err
		}
		activeDays := map[string]bool{}
		dayRows, err := tx.Query(ctx, `SELECT to_char(date_trunc('day', started_at + make_interval(mins => $2)), 'YYYY-MM-DD'), COALESCE(SUM(watched_seconds),0)::bigint
 FROM viewing_activity WHERE profile_id=$1 GROUP BY 1 HAVING COALESCE(SUM(watched_seconds),0) >= 60 ORDER BY 1 LIMIT 2000`, profileID, offset)
		if err != nil {
			return err
		}
		defer dayRows.Close()
		for dayRows.Next() {
			day, seconds := "", int64(0)
			if err := dayRows.Scan(&day, &seconds); err != nil {
				return err
			}
			if seconds >= 60 {
				activeDays[day] = true
			}
		}
		if err := dayRows.Err(); err != nil {
			return err
		}
		orderedDays := make([]string, 0, len(activeDays))
		for day := range activeDays {
			orderedDays = append(orderedDays, day)
		}
		sort.Strings(orderedDays)
		run, previous := 0, ""
		for _, day := range orderedDays {
			parsed, parseErr := time.Parse("2006-01-02", day)
			if parseErr != nil {
				continue
			}
			if previous != "" {
				prev, _ := time.Parse("2006-01-02", previous)
				if parsed.Sub(prev) == 24*time.Hour {
					run++
				} else {
					run = 1
				}
			} else {
				run = 1
			}
			if run > streakDays {
				streakDays = run
			}
			previous = day
		}
		localNow := time.Now().UTC().Add(time.Duration(offset) * time.Minute)
		for day := localNow.Format("2006-01-02"); activeDays[day]; {
			currentStreakDays++
			parsed, _ := time.Parse("2006-01-02", day)
			day = parsed.AddDate(0, 0, -1).Format("2006-01-02")
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"totalSeconds": total, "weekSeconds": week, "monthSeconds": month, "yearSeconds": year,
		"sessions": sessions, "completedSessions": completedSessions,
		"yearSessions": yearSessions, "yearCompletedSessions": yearCompletedSessions,
		"months": months, "streakDays": streakDays, "currentStreakDays": currentStreakDays,
		"items": items, "collectionEnabled": enabled, "legacyIncluded": false,
		"timezoneOffsetMinutes": offset, "generatedAt": time.Now().UTC(),
	}, nil
}

func (a *api) activityPreferences(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	if r.Method == http.MethodGet {
		var enabled bool
		if err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			if err := authorize(ctx, tx, u, profileID); err != nil {
				return err
			}
			return tx.QueryRow(ctx, `SELECT activity_enabled FROM profiles WHERE id=$1 AND account_id=$2`, profileID, u.Account).Scan(&enabled)
		}); err != nil {
			return nil, err
		}
		return map[string]any{"enabled": enabled}, nil
	}
	var b struct{ Enabled *bool }
	if decode(r, &b) != nil || b.Enabled == nil {
		return nil, bad
	}
	if err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE profiles SET activity_enabled=$3 WHERE id=$1 AND account_id=$2`, profileID, u.Account, *b.Enabled)
		return err
	}); err != nil {
		return nil, err
	}
	return map[string]any{"enabled": *b.Enabled}, nil
}

func (a *api) clearActivity(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	profileID := r.PathValue("profile")
	var deleted int64
	if err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := authorize(ctx, tx, u, profileID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM viewing_activity WHERE profile_id=$1 AND account_id=$2`, profileID, u.Account)
		if err != nil {
			return err
		}
		deleted = tag.RowsAffected()
		return nil
	}); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "deleted": deleted}, nil
}
