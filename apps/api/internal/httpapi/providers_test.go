package httpapi

import "testing"

func TestProviderDefs(t *testing.T) {
	if len(builtinProviders) == 0 || len(categoryLabels) == 0 {
		t.Fatal("defaults missing")
	}
	seen := map[string]bool{}
	for _, p := range builtinProviders {
		if p.ID == "" || p.Name == "" || p.Version < 1 || p.Category == "" || seen[p.ID] {
			t.Fatalf("invalid provider: %#v", p)
		}
		seen[p.ID] = true
	}
}
