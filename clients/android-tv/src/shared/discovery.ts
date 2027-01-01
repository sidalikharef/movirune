import type { Browse, CollectionsResponse, DiscoveryDefinition, DiscoveryQuery, Media, PersonSearchResult, RecommendationReason, Shelf } from "./contracts.ts";

export const reasonLabel = (reason?: RecommendationReason | null): string => {
  if (!reason?.key) return "";
  const value = reason.value ?? "";
  switch (reason.key) {
    case "because_watched": return "Because you watched " + value;
    case "genre_interest": return "Because you like " + value;
    case "preferred_language": return "Popular in your preferred language";
    case "liked": return "Because you liked " + value;
    case "new_release": return "New release matching your interests";
    case "popular": return "Popular now";
    case "recommended": return "Recommended for this profile";
    case "trending": return "Trending today";
    case "upcoming": return "Coming soon";
    case "hidden_gem": return "Hidden gem worth discovering";
    case "anime_interest": return "Because you enjoy anime";
    case "family_night": return "Great for family night";
    case "quick_watch": return "Finished in under 90 minutes";
    case "weekend_cinema": return "Perfect for weekend cinema";
    case "watchlist": return "From your watchlist";
    case "favorite": return "One of your favorites";
    case "upcoming_episode": return "Next episode " + value;
    case "recent_episode": return "Recently released " + value;
    default: return value || "Recommended for this profile";
  }
};

const shelfTitles: Record<string, string> = {
  "home.shelf.continueWatching": "Continue Watching",
  "home.shelf.recommended": "Recommended for You",
  "home.shelf.becauseWatched": "Because You Watched",
  "home.shelf.nextEpisodes": "Your Next Episodes",
  "home.shelf.recentEpisodes": "Recently Released Episodes",
  "home.shelf.fromWatchlist": "From Your Watchlist",
  "home.shelf.favoriteGenres": "Your Favorite Genres",
  "home.shelf.preferredLanguage": "Popular in Your Preferred Language",
  "home.shelf.animePicks": "Anime Picks",
  "home.shelf.trendingToday": "Trending Today",
  "home.shelf.popularWeek": "Popular This Week",
  "home.shelf.newMovies": "Newly Released Movies",
  "home.shelf.comingSoon": "Coming Soon",
  "home.shelf.hiddenGems": "Hidden Gems",
  "home.shelf.familyNight": "Family Night",
  "home.shelf.rediscoverFavorites": "Rediscover Your Favorites",
  "home.shelf.quickWatches": "Quick Watches under 90 minutes",
  "home.shelf.weekendCinema": "Weekend Cinema",
};

export function shelfTitle(shelf: Pick<Shelf, "titleKey" | "title" | "reason">): string {
  const base = shelfTitles[shelf.titleKey] ?? shelf.title;
  if (shelf.titleKey === "home.shelf.becauseWatched" && shelf.reason?.value) return base + " " + shelf.reason.value;
  return base;
}

export function dayDifference(date: string | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const target = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((target - today) / 86_400_000);
}

export type DiscoverFilters = {
  type: "all" | "movie" | "tv" | "anime";
  genres: number[];
  originalLanguage: string;
  decade: number;
  runtimeMin: number;
  runtimeMax: number;
  ratingMin: number;
  ratingMax: number;
  sort: "popularity.desc" | "vote_average.desc" | "primary_release_date.desc" | "first_air_date.desc";
  status: number | null;
  originCountry: string;
  region: string;
  animation: boolean;
  documentary: boolean;
  family: boolean;
  watchlistOnly: boolean;
  watched: "any" | "watched" | "unwatched";
  excludeWatched: boolean;
};

export const defaultDiscoverFilters: DiscoverFilters = {
  type: "all", genres: [], originalLanguage: "", decade: 0, runtimeMin: 0, runtimeMax: 0,
  ratingMin: 0, ratingMax: 0, sort: "popularity.desc", status: null, originCountry: "", region: "",
  animation: false, documentary: false, family: false, watchlistOnly: false, watched: "any", excludeWatched: false,
};

export const genreOptions: { id: number; label: string }[] = [
  { id: 28, label: "Action" }, { id: 12, label: "Adventure" }, { id: 16, label: "Animation" },
  { id: 35, label: "Comedy" }, { id: 80, label: "Crime" }, { id: 99, label: "Documentary" },
  { id: 18, label: "Drama" }, { id: 10751, label: "Family" }, { id: 14, label: "Fantasy" },
  { id: 27, label: "Horror" }, { id: 9648, label: "Mystery" }, { id: 10749, label: "Romance" },
  { id: 878, label: "Science Fiction" }, { id: 53, label: "Thriller" },
];
export const languageOptions: { code: string; label: string }[] = [
  { code: "", label: "Any language" }, { code: "en", label: "English" }, { code: "fr", label: "French" },
  { code: "ar", label: "Arabic" }, { code: "es", label: "Spanish" }, { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" }, { code: "hi", label: "Hindi" }, { code: "de", label: "German" },
  { code: "it", label: "Italian" }, { code: "pt", label: "Portuguese" }, { code: "tr", label: "Turkish" },
];
export const countryOptions: { code: string; label: string }[] = [
  { code: "", label: "Any region" }, { code: "US", label: "United States" }, { code: "GB", label: "United Kingdom" },
  { code: "FR", label: "France" }, { code: "KR", label: "South Korea" }, { code: "JP", label: "Japan" },
  { code: "IN", label: "India" }, { code: "ES", label: "Spain" }, { code: "EG", label: "Egypt" },
  { code: "SA", label: "Saudi Arabia" }, { code: "TR", label: "Türkiye" },
];
export const decadeOptions = [0, 2020, 2010, 2000, 1990, 1980, 1970, 1960];
export const statusOptions: { code: number; label: string }[] = [
  { code: 4, label: "Released / ended" }, { code: 0, label: "Returning / rumored" },
  { code: 2, label: "In production" }, { code: 1, label: "Planned" }, { code: 5, label: "Cancelled" },
];

export function countActiveFilters(filters: DiscoverFilters): number {
  let count = 0;
  if (filters.type !== "all") count++;
  if (filters.genres.length) count++;
  if (filters.originalLanguage) count++;
  if (filters.decade) count++;
  if (filters.runtimeMin || filters.runtimeMax) count++;
  if (filters.ratingMin || filters.ratingMax) count++;
  if (filters.sort !== "popularity.desc") count++;
  if (filters.status !== null) count++;
  if (filters.originCountry) count++;
  if (filters.animation) count++;
  if (filters.documentary) count++;
  if (filters.family) count++;
  if (filters.watchlistOnly) count++;
  if (filters.watched !== "any") count++;
  if (filters.excludeWatched) count++;
  return count;
}

function filterGenres(filters: DiscoverFilters): number[] {
  const genres = new Set(filters.genres);
  if (filters.animation) genres.add(16);
  if (filters.documentary) genres.add(99);
  if (filters.family) genres.add(10751);
  if (filters.type === "anime") genres.add(16);
  return Array.from(genres).slice(0, 6);
}

export function buildDiscoverQuery(filters: DiscoverFilters, kind: "movie" | "tv", language: string, page = 1): DiscoveryQuery {
  const query: DiscoveryQuery = { kind, feed: "filter", page, sort: filters.sort, language };
  const genres = filterGenres(filters);
  if (genres.length) query.genres = genres;
  if (filters.type === "anime") query.originalLanguage = "ja";
  else if (filters.originalLanguage) query.originalLanguage = filters.originalLanguage;
  if (filters.decade) { query.from = filters.decade + "-01-01"; query.to = filters.decade + 9 + "-12-31"; }
  if (filters.runtimeMin > 0) query.runtimeMin = filters.runtimeMin;
  if (filters.runtimeMax > 0) query.runtimeMax = filters.runtimeMax;
  if (filters.ratingMin > 0) query.ratingMin = filters.ratingMin;
  if (filters.ratingMax > 0) query.ratingMax = filters.ratingMax;
  if (filters.status !== null) query.status = filters.status;
  if (filters.originCountry) query.originCountry = filters.originCountry;
  if (filters.region) query.region = filters.region;
  if (filters.sort === "vote_average.desc") query.voteMin = 20;
  return query;
}

export function buildDiscoverQueries(filters: DiscoverFilters, language: string, page = 1): Browse[] {
  if (filters.type === "anime") return [buildDiscoverQuery(filters, "tv", language, page) as Browse, buildDiscoverQuery(filters, "movie", language, page) as Browse];
  if (filters.type === "all") return [buildDiscoverQuery(filters, "movie", language, page) as Browse, buildDiscoverQuery(filters, "tv", language, page) as Browse];
  return [buildDiscoverQuery(filters, filters.type, language, page) as Browse];
}

export function definitionQueries(def: DiscoveryDefinition, language: string, page = 1): Browse[] {
  return [def.query, ...(def.extraQueries ?? [])].map((query) => ({ ...query, page, language } as Browse));
}

const q = (query: Omit<DiscoveryQuery, "feed">): DiscoveryQuery => ({ feed: "filter", ...query });
export const fallbackMoods: DiscoveryDefinition[] = [
  { id: "feel-good", titleKey: "discover.mood.feelGood", title: "Feel Good", query: q({ kind: "movie", genre: 35, ratingMin: 6.5, voteMin: 100, sort: "popularity.desc" }) },
  { id: "mind-bending", titleKey: "discover.mood.mindBending", title: "Mind Bending", query: q({ kind: "movie", genres: [878, 9648], ratingMin: 6.8, voteMin: 100, sort: "vote_average.desc" }) },
  { id: "dark-mysterious", titleKey: "discover.mood.darkMysterious", title: "Dark & Mysterious", query: q({ kind: "movie", genre: 53, ratingMin: 6.8, voteMin: 200, sort: "vote_average.desc" }) },
  { id: "adrenaline-rush", titleKey: "discover.mood.adrenalineRush", title: "Adrenaline Rush", query: q({ kind: "movie", genre: 28, ratingMin: 6, voteMin: 200, sort: "popularity.desc" }) },
  { id: "emotional-stories", titleKey: "discover.mood.emotionalStories", title: "Emotional Stories", query: q({ kind: "movie", genre: 18, ratingMin: 7.2, voteMin: 300, sort: "vote_average.desc" }) },
  { id: "romantic-night", titleKey: "discover.mood.romanticNight", title: "Romantic Night", query: q({ kind: "movie", genre: 10749, ratingMin: 6.3, voteMin: 100, sort: "popularity.desc" }) },
  { id: "family-night", titleKey: "discover.mood.familyNight", title: "Family Night", query: q({ kind: "movie", genre: 10751, ratingMin: 6, voteMin: 50, sort: "popularity.desc" }) },
  { id: "laugh-out-loud", titleKey: "discover.mood.laughOutLoud", title: "Laugh Out Loud", query: q({ kind: "movie", genre: 35, voteMin: 100, sort: "popularity.desc" }) },
  { id: "late-night-horror", titleKey: "discover.mood.lateNightHorror", title: "Late Night Horror", query: q({ kind: "movie", genre: 27, ratingMin: 5.5, voteMin: 80, sort: "popularity.desc" }) },
  { id: "epic-adventures", titleKey: "discover.mood.epicAdventures", title: "Epic Adventures", query: q({ kind: "movie", genre: 12, runtimeMin: 110, ratingMin: 6.8, voteMin: 200, sort: "popularity.desc" }) },
  { id: "sci-fi-worlds", titleKey: "discover.mood.sciFiWorlds", title: "Sci-Fi Worlds", query: q({ kind: "movie", genre: 878, ratingMin: 6.5, voteMin: 150, sort: "popularity.desc" }) },
  { id: "relaxing-evening", titleKey: "discover.mood.relaxingEvening", title: "Relaxing Evening", query: q({ kind: "movie", genre: 99, ratingMin: 6.5, voteMin: 30, sort: "popularity.desc" }) },
  { id: "crime-investigation", titleKey: "discover.mood.crimeInvestigation", title: "Crime & Investigation", query: q({ kind: "tv", genre: 80, ratingMin: 7, voteMin: 100, sort: "popularity.desc" }) },
  { id: "short-and-sweet", titleKey: "discover.mood.shortAndSweet", title: "Short and Sweet", query: q({ kind: "movie", runtimeMax: 95, ratingMin: 6.3, voteMin: 100, sort: "popularity.desc" }) },
];
export const fallbackCollections: DiscoveryDefinition[] = [
  { id: "best-1990s", titleKey: "discover.collection.best1990s", title: "Best of the 1990s", query: q({ kind: "movie", from: "1990-01-01", to: "1999-12-31", voteMin: 500, sort: "vote_average.desc" }) },
  { id: "best-2000s", titleKey: "discover.collection.best2000s", title: "Best of the 2000s", query: q({ kind: "movie", from: "2000-01-01", to: "2009-12-31", voteMin: 500, sort: "vote_average.desc" }) },
  { id: "modern-scifi", titleKey: "discover.collection.modernScifi", title: "Modern science fiction", query: q({ kind: "movie", genre: 878, from: "2010-01-01", voteMin: 300, sort: "popularity.desc" }) },
  { id: "psychological-thrillers", titleKey: "discover.collection.psychologicalThrillers", title: "Psychological thrillers", query: q({ kind: "movie", genres: [53, 9648], voteMin: 300, sort: "vote_average.desc" }) },
  { id: "anime-essentials", titleKey: "discover.collection.animeEssentials", title: "Anime essentials", query: q({ kind: "tv", genre: 16, originalLanguage: "ja", voteMin: 200, sort: "vote_average.desc" }) },
  { id: "world-cinema", titleKey: "discover.collection.worldCinema", title: "World cinema", query: q({ kind: "movie", originalLanguage: "fr", from: "2000-01-01", voteMin: 500, sort: "vote_average.desc" }), extraQueries: [q({ kind: "movie", originalLanguage: "ko", from: "2000-01-01", voteMin: 300, sort: "vote_average.desc" }), q({ kind: "movie", originalLanguage: "ja", from: "2000-01-01", voteMin: 300, sort: "vote_average.desc" }), q({ kind: "movie", originalLanguage: "ar", from: "2000-01-01", voteMin: 100, sort: "vote_average.desc" })] },
  { id: "korean-cinema", titleKey: "discover.collection.koreanCinema", title: "Korean cinema", query: q({ kind: "movie", originalLanguage: "ko", voteMin: 100, sort: "popularity.desc" }) },
  { id: "arabic-cinema", titleKey: "discover.collection.arabicCinema", title: "Arabic cinema", query: q({ kind: "movie", originalLanguage: "ar", voteMin: 30, sort: "popularity.desc" }) },
  { id: "french-language-films", titleKey: "discover.collection.frenchFilms", title: "French-language films", query: q({ kind: "movie", originalLanguage: "fr", voteMin: 100, sort: "popularity.desc" }) },
  { id: "underrated-scifi", titleKey: "discover.collection.underratedScifi", title: "Underrated science fiction", query: q({ kind: "movie", genre: 878, voteMin: 100, voteCountMax: 3000, ratingMin: 6.5, sort: "vote_average.desc" }) },
];

export function definitionTitle(def: DiscoveryDefinition): string {
  const map: Record<string, string> = {
    "discover.mood.feelGood": "Feel Good", "discover.mood.mindBending": "Mind Bending", "discover.mood.darkMysterious": "Dark & Mysterious",
    "discover.mood.adrenalineRush": "Adrenaline Rush", "discover.mood.emotionalStories": "Emotional Stories", "discover.mood.romanticNight": "Romantic Night",
    "discover.mood.familyNight": "Family Night", "discover.mood.laughOutLoud": "Laugh Out Loud", "discover.mood.lateNightHorror": "Late Night Horror",
    "discover.mood.epicAdventures": "Epic Adventures", "discover.mood.sciFiWorlds": "Sci-Fi Worlds", "discover.mood.relaxingEvening": "Relaxing Evening",
    "discover.mood.crimeInvestigation": "Crime & Investigation", "discover.mood.shortAndSweet": "Short and Sweet",
    "discover.collection.best1990s": "Best of the 1990s", "discover.collection.best2000s": "Best of the 2000s",
    "discover.collection.modernScifi": "Modern science fiction", "discover.collection.psychologicalThrillers": "Psychological thrillers",
    "discover.collection.animeEssentials": "Anime essentials", "discover.collection.worldCinema": "World cinema",
    "discover.collection.koreanCinema": "Korean cinema", "discover.collection.arabicCinema": "Arabic cinema",
    "discover.collection.frenchFilms": "French-language films", "discover.collection.underratedScifi": "Underrated science fiction",
  };
  return map[def.titleKey] ?? def.title;
}

export function definitionKey(key: string, fallback: string): string { return key === "fallback" ? fallback : fallback; }

export function localDefinitions(response?: CollectionsResponse): { collections: DiscoveryDefinition[]; moods: DiscoveryDefinition[] } {
  if (response && Array.isArray(response.collections) && Array.isArray(response.moods) && response.collections.length && response.moods.length) return { collections: response.collections, moods: response.moods };
  return { collections: fallbackCollections, moods: fallbackMoods };
}

// --- Grouped Search (shared contract with desktop) ---
export type SearchableMedia = Pick<Media, "id" | "Name"> & Partial<Pick<Media, "OriginalTitle" | "Anime" | "Date" | "Language" | "Rating" | "Popularity" | "Genres" | "Overview">>;
export type SearchSectionId = "movies" | "tv" | "animeSeries" | "animeMovies" | "animeSpecials" | "people";

export function normalizeSearchText(value: string | null | undefined): string {
  return (value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}
const specialPattern = /\b(ova|oad|special|specials|recap|picture drama|bonus|short|episode 0|movie special)\b/i;
export function isAnimeMedia(item: Pick<Media, "id" | "Anime" | "Language" | "Genres">): boolean {
  if (item.Anime === true) return true;
  const genres = (item.Genres ?? []).map((genre) => genre.toLowerCase());
  return (item.Language ?? "").toLowerCase() === "ja" && genres.includes("animation");
}
export function classifySearchMedia(item: Pick<Media, "id" | "Name" | "Anime" | "Language" | "Genres">): Exclude<SearchSectionId, "people"> {
  const kind = item.id.startsWith("tmdb:tv:") ? "tv" : "movie";
  if (isAnimeMedia(item)) return kind === "movie" ? "animeMovies" : specialPattern.test(item.Name ?? "") ? "animeSpecials" : "animeSeries";
  return kind === "tv" ? "tv" : "movies";
}
function titleRelevance(title: string, query: string): number {
  const t = normalizeSearchText(title), q = normalizeSearchText(query);
  if (!t || !q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q + " ") || t.startsWith(q + ":")) return Math.max(520, 900 - (t.length - q.length) * 3);
  if (t.startsWith(q)) return 820;
  const words = t.split(" "), qw = q.split(" ");
  if (qw.every((w) => words.some((c) => c.startsWith(w)))) return Math.max(430, 720 - Math.max(0, words.length - qw.length) * 12);
  if (t.includes(q)) return 560;
  return 0;
}
export function searchRelevance(item: SearchableMedia, query: string): number {
  let score = Math.max(titleRelevance(item.Name, query), titleRelevance(item.OriginalTitle ?? "", query));
  if (!score) return 0;
  if (item.Rating != null && Number.isFinite(item.Rating)) score += Math.min(5, Math.max(0, item.Rating) * 0.4);
  if (item.Popularity != null && Number.isFinite(item.Popularity)) score += Math.min(4, Math.log10(item.Popularity + 1));
  return score;
}
export type GroupedMediaSection = { id: Exclude<SearchSectionId, "people">; title: string; score: number; items: { item: Media; relevance: number }[] };
export type GroupedPeopleSection = { id: "people"; title: string; score: number; items: { item: PersonSearchResult; relevance: number }[] };
export type GroupedSection = GroupedMediaSection | GroupedPeopleSection;
const sectionTitles: Record<SearchSectionId, string> = { movies: "Movies", tv: "TV Shows", animeSeries: "Anime Series", animeMovies: "Anime Movies", animeSpecials: "Anime Specials", people: "People" };
export const sectionOrder: SearchSectionId[] = ["movies", "tv", "animeSeries", "animeMovies", "animeSpecials", "people"];
export function groupSearchResults(items: Media[], query: string): GroupedMediaSection[] {
  const buckets = new Map<Exclude<SearchSectionId, "people">, { item: Media; relevance: number }[]>();
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item.id !== "string" || typeof item.Name !== "string" || seen.has(item.id)) continue;
    seen.add(item.id);
    const relevance = searchRelevance(item, query);
    if (relevance <= 0) continue;
    const id = classifySearchMedia(item);
    const bucket = buckets.get(id) ?? [];
    bucket.push({ item, relevance });
    buckets.set(id, bucket);
  }
  const sections: GroupedMediaSection[] = [];
  for (const [id, bucket] of buckets) {
    bucket.sort((a, b) => b.relevance - a.relevance || (b.item.Rating ?? 0) - (a.item.Rating ?? 0) || (b.item.Date ?? "").localeCompare(a.item.Date ?? "") || a.item.Name.localeCompare(b.item.Name));
    sections.push({ id, title: sectionTitles[id], score: bucket[0]?.relevance ?? 0, items: bucket });
  }
  sections.sort((a, b) => b.score - a.score || sectionOrder.indexOf(a.id) - sectionOrder.indexOf(b.id));
  return sections;
}
export function groupSearchPeople(people: PersonSearchResult[], query: string): GroupedPeopleSection | null {
  if (!normalizeSearchText(query) || !Array.isArray(people)) return null;
  const items: { item: PersonSearchResult; relevance: number }[] = [];
  const seen = new Set<string>();
  for (const person of people) {
    if (!person || typeof person.id !== "string" || typeof person.name !== "string" || seen.has(person.id)) continue;
    seen.add(person.id);
    const relevance = titleRelevance(person.name, query);
    if (relevance > 0) items.push({ item: person, relevance });
  }
  if (!items.length) return null;
  items.sort((a, b) => b.relevance - a.relevance || a.item.name.localeCompare(b.item.name));
  return { id: "people", title: sectionTitles.people, score: items[0]!.relevance, items };
}
export function visibleSearchSections<T extends GroupedSection>(sections: T[], filter: "all" | "movies" | "tv" | "anime" | "people"): T[] {
  if (filter === "all") return sections;
  if (filter === "movies") return sections.filter((s) => s.id === "movies" || s.id === "animeMovies");
  if (filter === "tv") return sections.filter((s) => s.id === "tv" || s.id === "animeSeries" || s.id === "animeSpecials");
  if (filter === "anime") return sections.filter((s) => s.id === "animeSeries" || s.id === "animeMovies" || s.id === "animeSpecials");
  return sections.filter((s) => s.id === "people");
}
