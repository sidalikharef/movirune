package httpapi

import "testing"

func TestValidDeviceName(t *testing.T) {
	for _, valid := range []string{"Living room TV", "Pixel 9", "Linux desktop"} {
		if !validDeviceName(valid) {
			t.Fatalf("valid device rejected: %q", valid)
		}
	}
	for _, invalid := range []string{"", "   ", "bad\nname", "bad\x00name", string(make([]byte, 81))} {
		if validDeviceName(invalid) {
			t.Fatalf("invalid device accepted: %q", invalid)
		}
	}
}
