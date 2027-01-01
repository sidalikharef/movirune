import type { DiscoveryQuery } from "./index.ts";

export type DiscoverType = "all" | "movie" | "tv" | "anime";
export type DiscoverSort = "popularity.desc" | "vote_average.desc" | "primary_release_date.desc" | "first_air_date.desc";
export type WatchedFilter = "any" | "watched" | "unwatched";

export type DiscoverFilters = {
  type: DiscoverType;
  genres: number[];
  originalLanguage: string;
  decade: number;
  runtimeMin: number;
  runtimeMax: number;
  ratingMin: number;
  ratingMax: number;
  sort: DiscoverSort;
  status: number | null;
  originCountry: string;
  region: string;
  animation: boolean;
  documentary: boolean;
  family: boolean;
  watchlistOnly: boolean;
  watched: WatchedFilter;
  excludeWatched: boolean;
};

export const defaultDiscoverFilters: DiscoverFilters = {
  type: "all",
  genres: [],
  originalLanguage: "",
  decade: 0,
  runtimeMin: 0,
  runtimeMax: 0,
  ratingMin: 0,
  ratingMax: 0,
  sort: "popularity.desc",
  status: null,
  originCountry: "",
  region: "",
  animation: false,
  documentary: false,
  family: false,
  watchlistOnly: false,
  watched: "any",
  excludeWatched: false,
};

export const genreOptions: readonly { id: number; labelKey: string; label: string }[] = [
  { id: 28, labelKey: "genre.action", label: "Action" },
  { id: 12, labelKey: "genre.adventure", label: "Adventure" },
  { id: 16, labelKey: "genre.animation", label: "Animation" },
  { id: 35, labelKey: "genre.comedy", label: "Comedy" },
  { id: 80, labelKey: "genre.crime", label: "Crime" },
  { id: 99, labelKey: "genre.documentary", label: "Documentary" },
  { id: 18, labelKey: "genre.drama", label: "Drama" },
  { id: 10751, labelKey: "genre.family", label: "Family" },
  { id: 14, labelKey: "genre.fantasy", label: "Fantasy" },
  { id: 36, labelKey: "genre.history", label: "History" },
  { id: 27, labelKey: "genre.horror", label: "Horror" },
  { id: 10402, labelKey: "genre.music", label: "Music" },
  { id: 9648, labelKey: "genre.mystery", label: "Mystery" },
  { id: 10749, labelKey: "genre.romance", label: "Romance" },
  { id: 878, labelKey: "genre.sciFi", label: "Science Fiction" },
  { id: 53, labelKey: "genre.thriller", label: "Thriller" },
  { id: 10752, labelKey: "genre.war", label: "War" },
  { id: 37, labelKey: "genre.western", label: "Western" },
];

export const languageOptions: readonly { code: string; labelKey: string; label: string }[] = [
  { code: "en", labelKey: "language.en", label: "English" },
  { code: "fr", labelKey: "language.fr", label: "French" },
  { code: "ar", labelKey: "language.ar", label: "Arabic" },
  { code: "es", labelKey: "language.es", label: "Spanish" },
  { code: "it", labelKey: "language.it", label: "Italian" },
  { code: "de", labelKey: "language.de", label: "German" },
  { code: "ja", labelKey: "language.ja", label: "Japanese" },
  { code: "ko", labelKey: "language.ko", label: "Korean" },
  { code: "pt", labelKey: "language.pt", label: "Portuguese" },
  { code: "ru", labelKey: "language.ru", label: "Russian" },
  { code: "hi", labelKey: "language.hi", label: "Hindi" },
  { code: "tr", labelKey: "language.tr", label: "Turkish" },
  { code: "zh", labelKey: "language.zh", label: "Chinese" },
];

export const countryOptions: readonly { code: string; labelKey: string; label: string }[] = [
  { code: "", labelKey: "country.any", label: "Any region" },
  { code: "US", labelKey: "country.US", label: "United States" },
  { code: "GB", labelKey: "country.GB", label: "United Kingdom" },
  { code: "FR", labelKey: "country.FR", label: "France" },
  { code: "KR", labelKey: "country.KR", label: "South Korea" },
  { code: "JP", labelKey: "country.JP", label: "Japan" },
  { code: "IN", labelKey: "country.IN", label: "India" },
  { code: "ES", labelKey: "country.ES", label: "Spain" },
  { code: "AR", labelKey: "country.AR", label: "Argentina" },
  { code: "EG", labelKey: "country.EG", label: "Egypt" },
  { code: "SA", labelKey: "country.SA", label: "Saudi Arabia" },
  { code: "TR", labelKey: "country.TR", label: "Türkiye" },
  { code: "CN", labelKey: "country.CN", label: "China" },
];

export const statusOptions: readonly { code: number; labelKey: string; label: string }[] = [
  { code: 4, labelKey: "status.released", label: "Released / ended" },
  { code: 0, labelKey: "status.returning", label: "Returning series / rumored" },
  { code: 2, labelKey: "status.production", label: "In production" },
  { code: 1, labelKey: "status.planned", label: "Planned" },
  { code: 5, labelKey: "status.cancelled", label: "Cancelled" },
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

export function filterGenres(filters: DiscoverFilters): number[] {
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
  if (filters.type === "anime") {
    query.originalLanguage = "ja";
  } else if (filters.originalLanguage) {
    query.originalLanguage = filters.originalLanguage;
  }
  if (filters.decade) {
    query.from = filters.decade + "-01-01";
    query.to = filters.decade + 9 + "-12-31";
  }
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

/** One or two real discovery requests. Anime and All combine movie + TV. */
export function buildDiscoverQueries(filters: DiscoverFilters, language: string, page = 1): DiscoveryQuery[] {
  if (filters.type === "anime") {
    return [buildDiscoverQuery(filters, "tv", language, page), buildDiscoverQuery(filters, "movie", language, page)];
  }
  if (filters.type === "all") {
    return [buildDiscoverQuery(filters, "movie", language, page), buildDiscoverQuery(filters, "tv", language, page)];
  }
  return [buildDiscoverQuery(filters, filters.type, language, page)];
}

export function applyClientFilters<T extends { id: string }>(
  items: T[],
  filters: DiscoverFilters,
  savedIds: readonly string[],
  watchedIds: ReadonlySet<string>,
): T[] {
  const saved = new Set(savedIds);
  return items.filter((item) => {
    if (filters.watchlistOnly && !saved.has(item.id)) return false;
    const watched = watchedIds.has(item.id);
    if (filters.excludeWatched && watched) return false;
    if (filters.watched === "watched" && !watched) return false;
    if (filters.watched === "unwatched" && watched) return false;
    return true;
  });
}
