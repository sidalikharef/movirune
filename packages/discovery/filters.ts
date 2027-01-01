import type { DiscoveryQuery } from "./index.ts";

export type DiscoverType =
  | "all"
  | "movie"
  | "tv"
  | "anime"
  | "anime-series"
  | "anime-movies"
  | "anime-specials";
export type DiscoverSort =
  | "recommended"
  | "popularity.desc"
  | "vote_average.desc"
  | "primary_release_date.desc"
  | "upcoming"
  | "oldest";
export type WatchedFilter = "any" | "watched" | "unwatched";

export type DiscoverFilters = {
  type: DiscoverType;
  genres: number[];
  originalLanguage: string;
  year: number;
  yearFrom: number;
  yearTo: number;
  decade: number;
  runtimeMin: number;
  runtimeMax: number;
  ratingMin: number;
  ratingMax: number;
  voteMin: number;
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
  year: 0,
  yearFrom: 0,
  yearTo: 0,
  decade: 0,
  runtimeMin: 0,
  runtimeMax: 0,
  ratingMin: 0,
  ratingMax: 0,
  voteMin: 0,
  sort: "recommended",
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

export const sortOptions: readonly { value: DiscoverSort; labelKey: string; label: string }[] = [
  { value: "recommended", labelKey: "discover.filters.recommended", label: "Recommended" },
  { value: "popularity.desc", labelKey: "discover.filters.mostPopular", label: "Most popular" },
  { value: "vote_average.desc", labelKey: "discover.filters.highestRated", label: "Highest rated" },
  { value: "primary_release_date.desc", labelKey: "discover.filters.recentlyReleased", label: "Recently released" },
  { value: "upcoming", labelKey: "discover.filters.upcoming", label: "Upcoming" },
  { value: "oldest", labelKey: "discover.filters.oldest", label: "Oldest" },
];

export const formatOptions: readonly { value: DiscoverType; labelKey: string; label: string }[] = [
  { value: "all", labelKey: "discover.filters.all", label: "All" },
  { value: "movie", labelKey: "discover.filters.movies", label: "Movies" },
  { value: "tv", labelKey: "discover.filters.series", label: "Series" },
  { value: "anime", labelKey: "discover.filters.anime", label: "Anime" },
];

export const animeFormatOptions: readonly { value: DiscoverType; labelKey: string; label: string }[] = [
  { value: "anime", labelKey: "catalog.format.allAnime", label: "All Anime" },
  { value: "anime-series", labelKey: "catalog.format.animeSeries", label: "Anime Series" },
  { value: "anime-movies", labelKey: "catalog.format.animeMovies", label: "Anime Movies" },
  { value: "anime-specials", labelKey: "catalog.format.animeSpecials", label: "Specials / OVA / ONA" },
];

const genreNames = new Map(genreOptions.map((option) => [option.id, option.label.toLowerCase()]));
const specialPattern = /\b(ova|oad|special|specials|recap|picture drama|bonus|short|episode 0|movie special)\b/i;

export function isAnimeType(type: DiscoverType): boolean {
  return type === "anime" || type === "anime-series" || type === "anime-movies" || type === "anime-specials";
}

export function isAnimeSpecialTitle(name: string): boolean {
  return specialPattern.test(name);
}

export function formatKind(type: DiscoverType): "movie" | "tv" | "both" {
  switch (type) {
    case "movie":
    case "anime-movies":
      return "movie";
    case "tv":
    case "anime-series":
    case "anime-specials":
      return "tv";
    default:
      return "both";
  }
}

function sameNumbers(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function countActiveFilters(filters: DiscoverFilters, baseline: DiscoverFilters = defaultDiscoverFilters): number {
  let count = 0;
  if (filters.type !== baseline.type) count++;
  if (!sameNumbers(filters.genres, baseline.genres)) count++;
  if (filters.originalLanguage !== baseline.originalLanguage) count++;
  if (filters.year !== baseline.year || filters.yearFrom !== baseline.yearFrom || filters.yearTo !== baseline.yearTo || filters.decade !== baseline.decade) count++;
  if (filters.runtimeMin !== baseline.runtimeMin || filters.runtimeMax !== baseline.runtimeMax) count++;
  if (filters.ratingMin !== baseline.ratingMin || filters.ratingMax !== baseline.ratingMax) count++;
  if (filters.voteMin !== baseline.voteMin) count++;
  if (filters.sort !== baseline.sort) count++;
  if (filters.status !== baseline.status) count++;
  if (filters.originCountry !== baseline.originCountry) count++;
  if (filters.animation !== baseline.animation) count++;
  if (filters.documentary !== baseline.documentary) count++;
  if (filters.family !== baseline.family) count++;
  if (filters.watchlistOnly !== baseline.watchlistOnly) count++;
  if (filters.watched !== baseline.watched) count++;
  if (filters.excludeWatched !== baseline.excludeWatched) count++;
  if (filters.region !== baseline.region) count++;
  return count;
}

export function filterGenres(filters: DiscoverFilters): number[] {
  const genres = new Set(filters.genres);
  if (!isAnimeType(filters.type)) {
    if (filters.animation) genres.add(16);
    if (filters.documentary) genres.add(99);
    if (filters.family) genres.add(10751);
  } else {
    genres.add(16);
  }
  return Array.from(genres).slice(0, 6);
}

function applyYearWindow(query: DiscoveryQuery, filters: DiscoverFilters): void {
  if (filters.year > 0) {
    query.year = filters.year;
    return;
  }
  if (filters.yearFrom > 0 || filters.yearTo > 0) {
    const from = filters.yearFrom > 0 ? filters.yearFrom : filters.yearTo;
    const to = filters.yearTo > 0 ? filters.yearTo : filters.yearFrom;
    if (from > 0 && to > 0 && from <= to) {
      query.from = from + "-01-01";
      query.to = to + "-12-31";
    }
    return;
  }
  if (filters.decade > 0) {
    query.from = filters.decade + "-01-01";
    query.to = filters.decade + 9 + "-12-31";
  }
}

export function buildDiscoverQuery(filters: DiscoverFilters, kind: "movie" | "tv", language: string, page = 1): DiscoveryQuery {
  const today = new Date().toISOString().slice(0, 10);
  const query: DiscoveryQuery = { kind, feed: "filter", page, language };
  const genres = filterGenres(filters);
  if (genres.length) query.genres = genres;
  const anime = isAnimeType(filters.type);
  if (anime) {
    query.originalLanguage = filters.originalLanguage || "ja";
  } else if (filters.originalLanguage) {
    query.originalLanguage = filters.originalLanguage;
  }
  applyYearWindow(query, filters);
  if (filters.runtimeMin > 0) query.runtimeMin = filters.runtimeMin;
  if (filters.runtimeMax > 0) query.runtimeMax = filters.runtimeMax;
  if (filters.ratingMin > 0) query.ratingMin = filters.ratingMin;
  if (filters.ratingMax > 0) query.ratingMax = filters.ratingMax;
  if (filters.voteMin > 0) query.voteMin = filters.voteMin;
  if (filters.status !== null) query.status = filters.status;
  if (filters.originCountry) query.originCountry = filters.originCountry;
  if (filters.region) query.region = filters.region;
  switch (filters.sort) {
    case "recommended":
      query.sort = "recommended";
      break;
    case "popularity.desc":
      query.sort = "popularity.desc";
      break;
    case "vote_average.desc":
      query.sort = "vote_average.desc";
      if (!query.voteMin) query.voteMin = 20;
      break;
    case "primary_release_date.desc":
      query.sort = kind === "tv" ? "first_air_date.desc" : "primary_release_date.desc";
      break;
    case "oldest":
      query.sort = kind === "tv" ? "first_air_date.asc" : "primary_release_date.asc";
      break;
    case "upcoming":
      query.sort = "popularity.desc";
      if (!query.from) query.from = today;
      break;
  }
  return query;
}

/** One or two real discovery requests. Anime and All combine movie + TV. */
export function buildDiscoverQueries(filters: DiscoverFilters, language: string, page = 1): DiscoveryQuery[] {
  switch (filters.type) {
    case "movie":
    case "anime-movies":
      return [buildDiscoverQuery(filters, "movie", language, page)];
    case "tv":
    case "anime-series":
    case "anime-specials":
      return [buildDiscoverQuery(filters, "tv", language, page)];
    case "anime":
      return [buildDiscoverQuery(filters, "tv", language, page), buildDiscoverQuery(filters, "movie", language, page)];
    case "all":
    default:
      return [buildDiscoverQuery(filters, "movie", language, page), buildDiscoverQuery(filters, "tv", language, page)];
  }
}

export type ClientFilterItem = {
  id: string;
  Name?: string;
  Language?: string | null;
  Date?: string;
  Runtime?: number;
  Rating?: number | null;
  Votes?: number;
  Genres?: string[] | null;
  Anime?: boolean;
};

function isAnimeRecord(item: ClientFilterItem): boolean {
  if (item.Anime === true) return true;
  return (item.Language ?? "").toLowerCase() === "ja" && (item.Genres ?? []).some((genre) => genre.toLowerCase() === "animation");
}

export function applyClientFilters<T extends ClientFilterItem>(
  items: T[],
  filters: DiscoverFilters,
  savedIds: readonly string[],
  watchedIds: ReadonlySet<string>,
): T[] {
  const saved = new Set(savedIds);
  const kind = formatKind(filters.type);
  const anime = isAnimeType(filters.type);
  const selectedGenres = filterGenres(filters).map((id) => genreNames.get(id)).filter(Boolean) as string[];
  const year = itemYear(filters);
  return items.filter((item) => {
    const itemKind = item.id.startsWith("tmdb:tv:") ? "tv" : "movie";
    if (kind !== "both" && itemKind !== kind) return false;
    if (anime && !isAnimeRecord(item)) return false;
    if (filters.type === "anime-specials" && !isAnimeSpecialTitle(item.Name ?? "")) return false;
    if (filters.type === "anime-series" && isAnimeSpecialTitle(item.Name ?? "")) return false;
    if (selectedGenres.length) {
      const itemGenres = new Set((item.Genres ?? []).map((genre) => genre.toLowerCase()));
      if (!selectedGenres.every((genre) => itemGenres.has(genre))) return false;
    }
    if (filters.originalLanguage && (item.Language ?? "").toLowerCase() !== filters.originalLanguage.toLowerCase()) return false;
    if (year && (!item.Date || !withinYears(item.Date, year.from, year.to))) return false;
    if (filters.runtimeMin > 0 && (item.Runtime ?? 0) < filters.runtimeMin) return false;
    if (filters.runtimeMax > 0 && (!item.Runtime || item.Runtime > filters.runtimeMax)) return false;
    if (filters.ratingMin > 0 && (item.Rating == null || item.Rating < filters.ratingMin)) return false;
    if (filters.ratingMax > 0 && (item.Rating == null || item.Rating > filters.ratingMax)) return false;
    if (filters.voteMin > 0 && (item.Votes ?? 0) < filters.voteMin) return false;
    if (!saved.has(item.id) && filters.watchlistOnly) return false;
    const watched = watchedIds.has(item.id);
    if (filters.excludeWatched && watched) return false;
    if (filters.watched === "watched" && !watched) return false;
    if (filters.watched === "unwatched" && watched) return false;
    return true;
  });
}

function itemYear(filters: DiscoverFilters): { from: number; to: number } | null {
  if (filters.year > 0) return { from: filters.year, to: filters.year };
  if (filters.yearFrom > 0 || filters.yearTo > 0) {
    const from = filters.yearFrom > 0 ? filters.yearFrom : filters.yearTo;
    const to = filters.yearTo > 0 ? filters.yearTo : filters.yearFrom;
    return from > 0 && to > 0 && from <= to ? { from, to } : null;
  }
  if (filters.decade > 0) return { from: filters.decade, to: filters.decade + 9 };
  return null;
}

function withinYears(date: string, from: number, to: number): boolean {
  const year = Number(date.slice(0, 4));
  return Number.isFinite(year) && year >= from && year <= to;
}
