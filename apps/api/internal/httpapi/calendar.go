package httpapi

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type calendarEvent struct {
	ID            string `json:"id"`
	Kind          string `json:"kind"`
	Source        string `json:"source"`
	Date          string `json:"date,omitempty"`
	Released      bool   `json:"released"`
	DaysRemaining *int   `json:"daysRemaining,omitempty"`
	Media         media  `json:"media"`
	Episode       *part  `json:"episode,omitempty"`
}

type calendarResponse struct {
	From            string          `json:"from"`
	To              string          `json:"to"`
	Events          []calendarEvent `json:"events"`
	ProfileRevision int64           `json:"profileRevision"`
	GeneratedAt     time.Time       `json:"generatedAt"`
}

func calendarDateRange(r *http.Request, now time.Time) (string, string, error) {
	from := now.UTC().AddDate(0, 0, -14).Format("2006-01-02")
	to := now.UTC().AddDate(0, 0, 60).Format("2006-01-02")
	parse := func(name, fallback string) (string, error) {
		value := strings.TrimSpace(r.URL.Query().Get(name))
		if value == "" {
			return fallback, nil
		}
		if _, err := time.Parse("2006-01-02", value); err != nil {
			return "", bad
		}
		return value, nil
	}
	var err error
	if from, err = parse("from", from); err != nil {
		return "", "", err
	}
	if to, err = parse("to", to); err != nil {
		return "", "", err
	}
	start, err1 := time.Parse("2006-01-02", from)
	end, err2 := time.Parse("2006-01-02", to)
	if err1 != nil || err2 != nil || end.Before(start) || end.Sub(start) > 366*24*time.Hour {
		return "", "", bad
	}
	return from, to, nil
}

func eventDaysRemaining(date string, now time.Time) *int {
	if date == "" {
		return nil
	}
	target, err := time.Parse("2006-01-02", date)
	if err != nil {
		return nil
	}
	today := time.Date(now.UTC().Year(), now.UTC().Month(), now.UTC().Day(), 0, 0, 0, 0, time.UTC)
	days := int(target.Sub(today).Hours() / 24)
	return &days
}

func (a *api) buildCalendarEvents(ctx context.Context, hc *homeContext, from, to string) ([]calendarEvent, error) {
	now := time.Now().UTC()
	today := now.Format("2006-01-02")
	events := map[string]calendarEvent{}
	addEvent := func(event calendarEvent) {
		if event.Date != "" {
			if event.Date < from || event.Date > to {
				return
			}
			event.Released = event.Date <= today
		} else {
			event.Released = false
		}
		event.DaysRemaining = eventDaysRemaining(event.Date, now)
		if existing, ok := events[event.ID]; ok {
			if existing.Date == "" && event.Date != "" {
				events[event.ID] = event
			}
			return
		}
		events[event.ID] = event
	}
	// Followed/watched series upcoming and recently released episodes.
	nextItems, _, _, err := a.buildEpisodeShelf(ctx, hc, true)
	if err != nil && len(nextItems) == 0 {
		return nil, err
	}
	for _, item := range nextItems {
		if item.NextEpisode == nil {
			continue
		}
		ep := *item.NextEpisode
		copy := item
		copy.NextEpisode = nil
		copy.LastEpisode = nil
		kind := "new_episode"
		if ep.Number == 1 {
			kind = "season_premiere"
		}
		id := "episode:" + item.ID + ":s" + strconv.Itoa(ep.Season) + ":e" + strconv.Itoa(ep.Number)
		addEvent(calendarEvent{ID: id, Kind: kind, Source: "series", Date: ep.Date, Media: copy, Episode: &ep})
	}
	recentItems, _, _, err := a.buildEpisodeShelf(ctx, hc, false)
	if err != nil && len(recentItems) == 0 {
		return nil, err
	}
	for _, item := range recentItems {
		if item.LastEpisode == nil {
			continue
		}
		ep := *item.LastEpisode
		copy := item
		copy.NextEpisode = nil
		copy.LastEpisode = nil
		kind := "new_episode"
		if ep.Number == 1 {
			kind = "season_premiere"
		}
		id := "episode:" + item.ID + ":s" + strconv.Itoa(ep.Season) + ":e" + strconv.Itoa(ep.Number)
		addEvent(calendarEvent{ID: id, Kind: kind, Source: "series", Date: ep.Date, Media: copy, Episode: &ep})
	}
	// Saved movies with real release dates or date-to-be-announced.
	savedIDs := []string{}
	seen := map[string]bool{}
	addSaved := func(raw string) {
		parent, kind, _, ok := parseMediaID(raw)
		if !ok || kind != "movie" || seen[parent] {
			return
		}
		seen[parent] = true
		savedIDs = append(savedIDs, parent)
	}
	for _, row := range hc.Signals.Watchlist {
		addSaved(row.ID)
	}
	for _, row := range hc.Signals.Favorites {
		addSaved(row.ID)
	}
	if len(savedIDs) > 0 {
		if len(savedIDs) > 20 {
			savedIDs = savedIDs[:20]
		}
		queries := make([]lookup, 0, len(savedIDs))
		for _, id := range savedIDs {
			_, kind, number, ok := parseMediaID(id)
			if !ok {
				continue
			}
			n, _ := strconv.Atoi(number)
			queries = append(queries, lookup{Kind: kind, Feed: "details", ID: n, Page: 1, Language: hc.Language})
		}
		results, detailErr := runLookups(ctx, a.tmdb, queries, hc.Kids)
		if detailErr != nil && len(results) == 0 {
			return nil, detailErr
		}
		for _, result := range results {
			if len(result.Items) == 0 {
				continue
			}
			item := result.Items[0]
			item.NextEpisode = nil
			item.LastEpisode = nil
			addEvent(calendarEvent{ID: "movie:" + item.ID, Kind: "movie", Source: "watchlist", Date: item.Date, Media: item})
		}
	}
	out := make([]calendarEvent, 0, len(events))
	for _, event := range events {
		out = append(out, event)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Date != out[j].Date {
			if out[i].Date == "" {
				return false
			}
			if out[j].Date == "" {
				return true
			}
			return out[i].Date < out[j].Date
		}
		if out[i].Kind != out[j].Kind {
			return out[i].Kind < out[j].Kind
		}
		return out[i].Media.Name < out[j].Media.Name
	})
	return out, nil
}

func (a *api) calendar(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	from, to, err := calendarDateRange(r, time.Now())
	if err != nil {
		return nil, err
	}
	signals, err := a.loadProfileSignals(ctx, u, r.PathValue("profile"))
	if err != nil {
		return nil, err
	}
	if a.tmdb.token == "" {
		return nil, failure{503, "metadata_unconfigured"}
	}
	if !a.allow("calendar:"+u.Account, 120) || !a.allow("tmdb", 600) {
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
	hc, err := a.homeContext(ctx, signals, r.PathValue("profile"), language, locale)
	if err != nil {
		return nil, err
	}
	events, err := a.buildCalendarEvents(ctx, hc, from, to)
	if err != nil {
		return nil, err
	}
	return calendarResponse{From: from, To: to, Events: events, ProfileRevision: hc.Revision, GeneratedAt: time.Now().UTC()}, nil
}
