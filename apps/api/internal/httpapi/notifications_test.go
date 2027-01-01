package httpapi

import (
	"testing"
	"time"
)

func TestNotificationQuietHours(t *testing.T) {
	start, end := 22, 7
	prefs := notificationPreferences{QuietStart: &start, QuietEnd: &end, UTCOffsetMinute: 60}
	if !notificationQuiet(prefs, time.Date(2027, 1, 1, 21, 30, 0, 0, time.UTC)) {
		t.Fatal("22:30 local should be quiet")
	}
	if !notificationQuiet(prefs, time.Date(2027, 1, 1, 5, 59, 0, 0, time.UTC)) {
		t.Fatal("06:59 local should be quiet")
	}
	if notificationQuiet(prefs, time.Date(2027, 1, 1, 6, 30, 0, 0, time.UTC)) {
		t.Fatal("07:30 local should not be quiet")
	}
	prefs.QuietStart = nil
	if notificationQuiet(prefs, time.Date(2027, 1, 1, 23, 0, 0, 0, time.UTC)) {
		t.Fatal("unset quiet hours must not suppress")
	}
}
