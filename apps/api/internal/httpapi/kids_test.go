package httpapi

import "testing"

func TestKidsCertificationPolicy(t *testing.T) {
	movie := func(body string) bool { return parseKidsCertification("movie", []byte(body)) }
	tv := func(body string) bool { return parseKidsCertification("tv", []byte(body)) }
	cases := []struct {
		name string
		got  bool
		want bool
	}{
		{"movie G", movie(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"G"}]}]}}`), true},
		{"movie PG", movie(`{"release_dates":{"results":[{"iso_3166_1":"GB","release_dates":[{"certification":"PG"}]}]}}`), true},
		{"movie PG-13", movie(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"PG-13"}]}]}}`), false},
		{"movie R", movie(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"R"}]}]}}`), false},
		{"movie unrated", movie(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"NR"}]}]}}`), false},
		{"movie missing", movie(`{}`), false},
		{"movie mixed", movie(`{"release_dates":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"G"}]},{"iso_3166_1":"CA","release_dates":[{"certification":"14A"}]}]}}`), false},
		{"tv TV-Y", tv(`{"results":[{"iso_3166_1":"US","rating":"TV-Y"}]}`), true},
		{"tv TV-PG", tv(`{"results":[{"iso_3166_1":"US","rating":"TV-PG"}]}`), true},
		{"tv TV-14", tv(`{"results":[{"iso_3166_1":"US","rating":"TV-14"}]}`), false},
		{"tv TV-MA", tv(`{"results":[{"iso_3166_1":"US","rating":"TV-MA"}]}`), false},
		{"tv missing", tv(`{}`), false},
	}
	for _, tc := range cases {
		if tc.got != tc.want {
			t.Fatalf("%s: got %v want %v", tc.name, tc.got, tc.want)
		}
	}
}
