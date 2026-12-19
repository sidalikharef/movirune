package httpapi

import "testing"

func TestSyncValueLibraryCollectionsAndFavorites(t *testing.T) {
	if value, err := (mutation{Key: "k", Kind: "favorite", Item: "tmdb:movie:1"}).value(); err != nil || value != true {
		t.Fatalf("favorite rejected: %v %v", value, err)
	}
	if value, err := (mutation{Key: "k", Kind: "favorite", Item: "tmdb:movie:1", Delete: true}).value(); err != nil || value != nil {
		t.Fatalf("favorite delete rejected: %v %v", value, err)
	}
	c := &collectionPayload{Name: " Weekend ", Items: []string{"tmdb:movie:1", "tmdb:tv:2"}}
	value, err := (mutation{Key: "k", Kind: "collection", Item: "c-1", Collection: c}).value()
	if err != nil {
		t.Fatalf("collection rejected: %v", err)
	}
	got := value.(collectionPayload)
	if got.Name != "Weekend" || len(got.Items) != 2 {
		t.Fatalf("collection normalization: %#v", got)
	}
	for _, bad := range []mutation{
		{Key: "k", Kind: "collection", Item: "c-1"},
		{Key: "k", Kind: "collection", Item: "c-1", Collection: &collectionPayload{Name: "bad", Items: []string{"../secret"}}},
		{Key: "k", Kind: "collection", Item: "c-1", Collection: &collectionPayload{Name: "bad", Items: []string{"tmdb:movie:1", "tmdb:movie:1"}}},
	} {
		if _, err := bad.value(); err == nil {
			t.Fatalf("invalid collection accepted: %#v", bad)
		}
	}
	if value, err := (mutation{Key: "k", Kind: "collection", Item: "c-1", Delete: true}).value(); err != nil || value != nil {
		t.Fatalf("collection delete rejected: %v %v", value, err)
	}
}
