import assert from "node:assert/strict";
import test from "node:test";
import {
  applyClientFilters,
  buildDiscoverQueries,
  buildDiscoverQuery,
  countActiveFilters,
  defaultDiscoverFilters,
  fallbackCollections,
  fallbackMoods,
  filterSearchSections,
  groupSearchPeople,
  groupSearchResults,
  searchRelevance,
  type DiscoverFilters,
  type SearchableMedia,
} from "../packages/discovery/index.ts";

const item = (id: string, Name: string, extra: Partial<SearchableMedia> = {}): SearchableMedia => ({
  id, Name, Date: "2024-01-01", Language: "en", Rating: 8, Popularity: 100, Genres: ["Drama"], ...extra,
});

function filters(patch: Partial<DiscoverFilters>): DiscoverFilters {
  return { ...defaultDiscoverFilters, ...patch };
}

test("smart filter queries combine real TMDB parameters", () => {
  const korean = buildDiscoverQueries(filters({ type: "movie", genres: [53], originalLanguage: "ko", decade: 2020 }), "en", 2);
  assert.equal(korean.length, 1);
  assert.equal(korean[0]!.kind, "movie");
  assert.equal(korean[0]!.feed, "filter");
  assert.deepEqual(korean[0]!.genres, [53]);
  assert.equal(korean[0]!.originalLanguage, "ko");
  assert.equal(korean[0]!.from, "2020-01-01");
  assert.equal(korean[0]!.to, "2029-12-31");
  assert.equal(korean[0]!.page, 2);
  const arabic = buildDiscoverQuery(filters({ type: "movie", genres: [35], originalLanguage: "ar", runtimeMax: 100 }), "movie", "en");
  assert.equal(arabic.originalLanguage, "ar");
  assert.equal(arabic.runtimeMax, 100);
  assert.deepEqual(arabic.genres, [35]);
  const scifi = buildDiscoverQuery(filters({ type: "movie", genres: [878], decade: 1990, ratingMin: 7 }), "movie", "en");
  assert.equal(scifi.ratingMin, 7);
  assert.equal(scifi.from, "1990-01-01");
  assert.equal(scifi.to, "1999-12-31");
  const anime = buildDiscoverQueries(filters({ type: "anime", status: 0 }), "en");
  assert.deepEqual(anime.map((query) => query.kind), ["tv", "movie"]);
  assert.ok(anime.every((query) => query.genres?.includes(16) && query.originalLanguage === "ja"));
  const toggles = buildDiscoverQuery(filters({ animation: true, documentary: true, family: true }), "movie", "en");
  assert.deepEqual(toggles.genres, [16, 99, 10751]);
  assert.equal(countActiveFilters(filters({ type: "tv", originalLanguage: "fr", excludeWatched: true })), 3);
});

test("moods and collections are deterministic metadata queries", () => {
  assert.equal(fallbackMoods.length, 14);
  assert.equal(fallbackCollections.length, 10);
  const ids = new Set([...fallbackMoods, ...fallbackCollections].map((definition) => definition.id));
  assert.equal(ids.size, 24);
  for (const definition of [...fallbackMoods, ...fallbackCollections]) {
    assert.equal(definition.query.feed, "filter");
    assert.ok(definition.query.kind === "movie" || definition.query.kind === "tv");
    assert.ok(definition.titleKey.startsWith("discover."));
  }
});

test("search grouping classifies formats from metadata and puts exact matches first", () => {
  const results: SearchableMedia[] = [
    item("tmdb:tv:1001", "Steins;Gate 0", { Language: "ja", Genres: ["Animation"], Anime: true, Rating: 8.4 }),
    item("tmdb:tv:1000", "Steins;Gate", { Language: "ja", Genres: ["Animation"], Anime: true, Rating: 8.8, Popularity: 500 }),
    item("tmdb:movie:1002", "Steins;Gate: The Movie", { Language: "ja", Genres: ["Animation"], Anime: true, Rating: 8.0 }),
    item("tmdb:tv:1003", "Steins;Gate: OVA - Open the Missing Link", { Language: "ja", Genres: ["Animation"], Anime: true, Rating: 7.7 }),
    item("tmdb:movie:1004", "Steins;Gate Live Action", { Language: "en", Genres: ["Drama"], Rating: 5.5 }),
    item("tmdb:movie:1004", "Steins;Gate Live Action", { Language: "en", Genres: ["Drama"], Rating: 5.5 }),
  ];
  const grouped = groupSearchResults(results, "Steins;Gate").sections;
  // Exact series match has the strongest relevance.
  assert.equal(grouped[0]!.id, "animeSeries");
  assert.equal(grouped[0]!.items[0]!.item.Name, "Steins;Gate");
  assert.equal(grouped[0]!.items[1]!.item.Name, "Steins;Gate 0");
  assert.equal(grouped.find((section) => section.id === "animeMovies")?.items[0]!.item.Name, "Steins;Gate: The Movie");
  assert.equal(grouped.find((section) => section.id === "animeSpecials")?.items[0]!.item.Name, "Steins;Gate: OVA - Open the Missing Link");
  assert.equal(grouped.find((section) => section.id === "movies")?.items.length, 1, "duplicate ids are removed");
  assert.ok(searchRelevance(item("tmdb:tv:1", "Steins;Gate"), "Steins;Gate") > searchRelevance(item("tmdb:tv:2", "Steins;Gate 0"), "Steins;Gate"));
  // Empty sections are not returned.
  assert.equal(grouped.map((section) => section.id).includes("tv"), false);
});

test("search grouping is general across movies, series, anime and empty people", () => {
  const office = groupSearchResults([
    item("tmdb:tv:2", "The Office", { Genres: ["Comedy"] }),
    item("tmdb:tv:3", "The Office US", { Genres: ["Comedy"] }),
    item("tmdb:movie:4", "The Office Movie"),
  ], "The Office").sections;
  assert.equal(office[0]!.id, "tv");
  assert.equal(office[0]!.items[0]!.item.Name, "The Office");
  const batman = groupSearchResults([
    item("tmdb:movie:1", "Batman"),
    item("tmdb:tv:2", "Batman: The Animated Series", { Genres: ["Animation"] }),
  ], "Batman").sections;
  assert.equal(batman[0]!.id, "movies");
  const anime = groupSearchResults([
    item("tmdb:tv:1", "One Piece", { Anime: true, Language: "ja", Genres: ["Animation"] }),
    item("tmdb:movie:2", "One Piece Film: Red", { Anime: true, Language: "ja", Genres: ["Animation"] }),
  ], "One Piece").sections;
  assert.equal(anime[0]!.id, "animeSeries");
  assert.equal(filterSearchSections([...anime, { id: "people", titleKey: "search.section.people", score: 100, items: [] }], "movie").map((section) => section.id).join(","), "animeMovies");
  assert.equal(groupSearchPeople([], "Steins;Gate"), null);
  const people = groupSearchPeople([{ id: "tmdb:person:1", name: "John Smith" }, { id: "tmdb:person:2", name: "Jane Doe" }], "John");
  assert.equal(people?.items[0]!.item.name, "John Smith");
});

test("search normalization keeps Arabic and Japanese scripts", () => {
  const arabic = item("tmdb:movie:8001", "فيلم عربي", { OriginalTitle: "فيلم عربي" });
  assert.ok(searchRelevance(arabic, "فيلم") > 0);
  const japanese = item("tmdb:tv:8002", "進撃の巨人", { Language: "ja", Genres: ["Animation"], Anime: true });
  assert.ok(searchRelevance(japanese, "進撃の巨人") > 1000);
  const romanized = item("tmdb:tv:8003", "Attack on Titan", { OriginalTitle: "進撃の巨人", Language: "ja", Genres: ["Animation"], Anime: true });
  assert.ok(searchRelevance(romanized, "進撃の巨人") > 0);
});

test("search relevance handles punctuation, case and original titles", () => {
  const steins = item("tmdb:tv:1", "STEINS;GATE", { OriginalTitle: "シュタインズ・ゲート" });
  assert.ok(searchRelevance(steins, "steins gate") > 1000);
  const sequel = item("tmdb:tv:2", "Steins;Gate 0");
  assert.ok(searchRelevance(steins, "Steins;Gate") > searchRelevance(sequel, "Steins;Gate"));
  assert.equal(searchRelevance(item("tmdb:tv:3", "Unrelated"), "Steins;Gate"), 0);
});

test("localization catalogs cover English, French and Arabic keys with RTL-safe placeholders", async () => {
  const { catalog, t } = await import("../packages/i18n/index.ts");
  const englishKeys = Object.keys(catalog.en);
  assert.ok(englishKeys.length > 40);
  assert.deepEqual(Object.keys(catalog.fr).sort(), englishKeys.slice().sort());
  assert.deepEqual(Object.keys(catalog.ar).sort(), englishKeys.slice().sort());
  assert.equal(t("ar", "discover.title"), "اكتشف");
  assert.equal(t("fr", "home.shelf.recommended"), "Recommandé pour vous");
  assert.equal(t("de", "home.hero.moreDetails"), "More Details", "unsupported locales fall back to English");
  assert.equal(t("en", "reason.because_watched", { value: "Orbit" }), "Because you watched Orbit");
  assert.equal(t("ar", "upcoming.daysRemaining", { count: 3 }), "يصدر خلال 3 يوم");
  assert.equal(t("fr", "home.feedback.menu", { title: "Orbit" }), "Options de recommandation pour Orbit");
});

test("unified smart filters build year, range, anime format and sort queries", () => {
  const year = buildDiscoverQuery(filters({ type: "movie", year: 2025, sort: "oldest" }), "movie", "en");
  assert.equal(year.year, 2025);
  assert.equal(year.sort, "primary_release_date.asc");
  const range = buildDiscoverQuery(filters({ type: "tv", yearFrom: 1995, yearTo: 2004, sort: "primary_release_date.desc" }), "tv", "en");
  assert.equal(range.from, "1995-01-01");
  assert.equal(range.to, "2004-12-31");
  assert.equal(range.sort, "first_air_date.desc");
  const animeSeries = buildDiscoverQueries(filters({ type: "anime-series" }), "en");
  assert.equal(animeSeries.length, 1);
  assert.equal(animeSeries[0]!.kind, "tv");
  assert.ok(animeSeries[0]!.genres?.includes(16));
  assert.equal(animeSeries[0]!.originalLanguage, "ja");
  const animeMovies = buildDiscoverQueries(filters({ type: "anime-movies", originalLanguage: "zh" }), "en");
  assert.equal(animeMovies[0]!.kind, "movie");
  assert.equal(animeMovies[0]!.originalLanguage, "zh");
  const animeSpecials = buildDiscoverQueries(filters({ type: "anime-specials" }), "en");
  assert.equal(animeSpecials[0]!.kind, "tv");
  const upcoming = buildDiscoverQuery(filters({ type: "movie", sort: "upcoming" }), "movie", "en");
  assert.ok(upcoming.from);
  assert.equal(upcoming.sort, "popularity.desc");
  const recommended = buildDiscoverQuery(filters({ type: "movie", sort: "recommended" }), "movie", "en");
  assert.equal(recommended.sort, "recommended");
});

test("client filters combine metadata, format, anime specials and watch state", () => {
  const items = [
    item("tmdb:tv:1", "One Piece", { Language: "ja", Genres: ["Animation", "Action"], Anime: true, Date: "1999-10-20", Rating: 8.7, Votes: 500, Runtime: 24 }),
    item("tmdb:tv:2", "One Piece OVA", { Language: "ja", Genres: ["Animation"], Anime: true, Date: "2000-01-01", Rating: 7.5, Votes: 50, Runtime: 30 }),
    item("tmdb:movie:3", "Anime Film", { Language: "ja", Genres: ["Animation"], Anime: true, Date: "2024-01-01", Rating: 8.0, Votes: 100, Runtime: 110 }),
    item("tmdb:movie:4", "English Film", { Language: "en", Genres: ["Drama"], Date: "2024-01-01", Rating: 7.0, Votes: 100, Runtime: 100 }),
  ];
  const filtered = applyClientFilters(items, filters({ type: "anime-series" }), [], new Set());
  assert.deepEqual(filtered.map((entry) => entry.id), ["tmdb:tv:1"]);
  const specials = applyClientFilters(items, filters({ type: "anime-specials" }), [], new Set());
  assert.deepEqual(specials.map((entry) => entry.id), ["tmdb:tv:2"]);
  const action = applyClientFilters(items, filters({ type: "anime", genres: [28], year: 1999, ratingMin: 8 }), [], new Set());
  assert.deepEqual(action.map((entry) => entry.id), ["tmdb:tv:1"]);
  const watch = applyClientFilters(items, filters({ type: "all", watchlistOnly: true, watched: "unwatched" }), ["tmdb:movie:4"], new Set(["tmdb:tv:1"]));
  assert.deepEqual(watch.map((entry) => entry.id), ["tmdb:movie:4"]);
  const baseline = { ...defaultDiscoverFilters, type: "movie" as const };
  assert.equal(countActiveFilters(filters({ type: "movie" }), baseline), 0);
  assert.equal(countActiveFilters(filters({ type: "movie", genres: [28] }), baseline), 1);
});
