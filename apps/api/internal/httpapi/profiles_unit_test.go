package httpapi

import "testing"

func TestProfilePINPolicy(t *testing.T) {
	for _, pin := range []string{"0000", "7458", "9999"} {
		if !pinPattern.MatchString(pin) {
			t.Fatalf("four-digit PIN rejected: %q", pin)
		}
	}
	for _, pin := range []string{"", "123", "12345", "12a4", " 1234", "1234\n"} {
		if pinPattern.MatchString(pin) {
			t.Fatalf("invalid new PIN accepted: %q", pin)
		}
	}
	for _, legacy := range []string{"7458", "07458"} {
		if !legacyPinPattern.MatchString(legacy) {
			t.Fatalf("legacy unlock PIN rejected: %q", legacy)
		}
	}
	if legacyPinPattern.MatchString("12345678901") || legacyPinPattern.MatchString("123") {
		t.Fatal("legacy PIN bounds broken")
	}
}
