import type { PersonSummary } from "./index.ts";

export type SearchSectionId = "movies" | "tv" | "animeSeries" | "animeMovies" | "animeSpecials" | "people";

export const searchSectionOrder: readonly SearchSectionId[] = ["movies", "tv", "animeSeries", "animeMovies", "animeSpecials", "people"];

export type SearchableMedia = {
  id: string;
  Name: string;
  OriginalTitle?: string | null;
  Anime?: boolean;
  Date?: string;
  Language?: string | null;
  Rating?: number | null;
  Popularity?: number;
  Genres?: string[] | null;
  Overview?: string;
};

export type GroupedSection<T extends SearchableMedia = SearchableMedia> = {
  id: "movies" | "tv" | "animeSeries" | "animeMovies" | "animeSpecials";
  titleKey: string;
  score: number;
  items: Array<{ item: T; relevance: number }>;
};

export type GroupedPeopleSection = {
  id: "people";
  titleKey: string;
  score: number;
  items: Array<{ item: PersonSummary; relevance: number }>;
};

export type GroupedSearch<T extends SearchableMedia = SearchableMedia> = {
  sections: Array<GroupedSection<T> | GroupedPeopleSection>;
  total: number;
};

export function normalizeSearchText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const specialPattern = /\b(ova|oad|special|specials|recap|picture drama|bonus|short|episode 0|movie special)\b/i;

export function isAnimeMedia(item: Pick<SearchableMedia, "id" | "Anime" | "Language" | "Genres">): boolean {
  if (item.Anime === true) return true;
  const genres = (item.Genres ?? []).map((genre) => genre.toLowerCase());
  return (item.Language ?? "").toLowerCase() === "ja" && genres.includes("animation");
}

export function classifySearchMedia(item: Pick<SearchableMedia, "id" | "Name" | "Anime" | "Language" | "Genres">): Exclude<SearchSectionId, "people"> {
  const kind = item.id.startsWith("tmdb:tv:") ? "tv" : "movie";
  const anime = isAnimeMedia(item);
  if (anime) {
    if (kind === "movie") return "animeMovies";
    if (specialPattern.test(item.Name ?? "")) return "animeSpecials";
    return "animeSeries";
  }
  return kind === "tv" ? "tv" : "movies";
}

function titleRelevance(title: string, query: string, exactBoost = 0): number {
  const normalizedTitle = normalizeSearchText(title);
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedTitle || !normalizedQuery) return 0;
  if (normalizedTitle === normalizedQuery) return 1000 + exactBoost;
  if (normalizedTitle.startsWith(normalizedQuery + " ") || normalizedTitle.startsWith(normalizedQuery + ":")) {
    const extra = normalizedTitle.length - normalizedQuery.length;
    return Math.max(520, 900 - extra * 3);
  }
  if (normalizedTitle.startsWith(normalizedQuery)) return 820;
  const words = normalizedTitle.split(" ");
  const queryWords = normalizedQuery.split(" ");
  if (queryWords.every((word) => words.some((candidate) => candidate.startsWith(word)))) {
    const extra = Math.max(0, words.length - queryWords.length);
    return Math.max(430, 720 - extra * 12);
  }
  if (normalizedTitle.includes(normalizedQuery)) return 560;
  return 0;
}

export function searchRelevance(item: SearchableMedia, query: string): number {
  const primary = titleRelevance(item.Name, query);
  const original = titleRelevance(item.OriginalTitle ?? "", query);
  let score = Math.max(primary, original);
  if (!score) return 0;
  // Mild, deterministic tie breaking from real metadata only.
  if (item.Rating != null && Number.isFinite(item.Rating)) score += Math.min(5, Math.max(0, item.Rating) * 0.4);
  if (item.Popularity != null && Number.isFinite(item.Popularity)) score += Math.min(4, Math.log10(item.Popularity + 1));
  if (item.Date && /^\d{4}/.test(item.Date)) score += Math.max(0, Math.min(2, (Number(item.Date.slice(0, 4)) - 1950) / 100));
  return score;
}

export function groupSearchResults<T extends SearchableMedia>(items: T[], query: string): GroupedSearch<T> {
  const buckets = new Map<Exclude<SearchSectionId, "people">, Array<{ item: T; relevance: number }>>();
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
  const titleKeys: Record<Exclude<SearchSectionId, "people">, string> = {
    movies: "search.section.movies",
    tv: "search.section.tv",
    animeSeries: "search.section.animeSeries",
    animeMovies: "search.section.animeMovies",
    animeSpecials: "search.section.animeSpecials",
  };
  const sections: GroupedSection<T>[] = [];
  for (const [id, bucket] of buckets) {
    bucket.sort((a, b) => b.relevance - a.relevance || (b.item.Rating ?? 0) - (a.item.Rating ?? 0) || (b.item.Date ?? "").localeCompare(a.item.Date ?? "") || a.item.Name.localeCompare(b.item.Name));
    const score = bucket[0]?.relevance ?? 0;
    sections.push({ id, titleKey: titleKeys[id], score, items: bucket });
  }
  sections.sort((a, b) => b.score - a.score || searchSectionOrder.indexOf(a.id) - searchSectionOrder.indexOf(b.id));
  return { sections, total: sections.reduce((count, section) => count + section.items.length, 0) };
}

export function groupSearchPeople(people: PersonSummary[], query: string): GroupedPeopleSection | null {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery || !Array.isArray(people)) return null;
  const items: Array<{ item: PersonSummary; relevance: number }> = [];
  const seen = new Set<string>();
  for (const person of people) {
    if (!person || typeof person.id !== "string" || typeof person.name !== "string" || seen.has(person.id)) continue;
    seen.add(person.id);
    const relevance = titleRelevance(person.name, query);
    if (relevance <= 0) continue;
    items.push({ item: person, relevance });
  }
  if (!items.length) return null;
  items.sort((a, b) => b.relevance - a.relevance || a.item.name.localeCompare(b.item.name));
  return { id: "people", titleKey: "search.section.people", score: items[0]!.relevance, items };
}

export function filterSearchSections<T extends SearchableMedia>(sections: Array<GroupedSection<T> | GroupedPeopleSection>, filter: "all" | "movie" | "tv" | "anime" | "people"): Array<GroupedSection<T> | GroupedPeopleSection> {
  switch (filter) {
    case "movie":
      return sections.filter((section) => section.id === "movies" || section.id === "animeMovies");
    case "tv":
      return sections.filter((section) => section.id === "tv" || section.id === "animeSeries" || section.id === "animeSpecials");
    case "anime":
      return sections.filter((section) => section.id === "animeSeries" || section.id === "animeMovies" || section.id === "animeSpecials");
    case "people":
      return sections.filter((section) => section.id === "people");
    default:
      return sections;
  }
}

export function searchSectionHeading(section: GroupedSection | GroupedPeopleSection): string {
  return section.titleKey;
}
