package httpapi

import (
	"testing"
	"time"
)

func TestActivityPayloadValidation(t *testing.T) {
	key := "12345678-1234-1234-1234-123456789abc"
	if !validActivityPayload(key, "tmdb:movie:10", "movie", 120, 600, false) {
		t.Fatal("valid activity rejected")
	}
	if !validActivityPayload(key, "local:original", "local", 10, 0, false) {
		t.Fatal("valid local activity rejected")
	}
	for _, tc := range []struct {
		key, item, kind   string
		watched, duration int
		completed         bool
	}{
		{"bad", "tmdb:movie:10", "movie", 1, 10, false},
		{key, "../secret", "movie", 1, 10, false},
		{key, "tmdb:movie:10", "BAD KING", 1, 10, false},
		{key, "tmdb:movie:10", "movie", -1, 10, false},
		{key, "tmdb:movie:10", "movie", 11, 10, false},
		{key, "tmdb:movie:10", "movie", 0, 200000, false},
		{key, "tmdb:movie:10", "movie", 0, 0, true},
	} {
		if validActivityPayload(tc.key, tc.item, tc.kind, tc.watched, tc.duration, tc.completed) {
			t.Fatalf("invalid activity accepted: %+v", tc)
		}
	}
}

func TestActivityWindowUsesLocalWeekMonthAndYearBoundaries(t *testing.T) {
	now := time.Date(2027, 1, 1, 23, 30, 0, 0, time.UTC)
	window := activityWindowFor(now, 60)
	// Local time is 2027-01-02 00:30 Saturday; week started Monday 2026-12-28 local.
	if window.WeekStart != time.Date(2026, 12, 27, 23, 0, 0, 0, time.UTC) {
		t.Fatalf("week start %s", window.WeekStart)
	}
	if window.MonthStart != time.Date(2026, 12, 31, 23, 0, 0, 0, time.UTC) {
		t.Fatalf("month start %s", window.MonthStart)
	}
	if window.YearStart != time.Date(2026, 12, 31, 23, 0, 0, 0, time.UTC) {
		t.Fatalf("year start %s", window.YearStart)
	}
}
