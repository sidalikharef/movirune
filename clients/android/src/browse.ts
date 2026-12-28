/* SPDX-License-Identifier: GPL-3.0-or-later */
import type { Browse, Media, Results } from "./contracts.ts";

export type Category = "all" | "movies" | "series" | "anime";
export const categories: readonly { id: Category; label: string }[] = [
  { id: "all", label: "All" },
  { id: "movies", label: "Movies" },
  { id: "series", label: "Series" },
  { id: "anime", label: "Anime" },
];

/** Reuse the account API's actual movie/TV contracts. Anime is Japanese
 * animation (TMDB genre 16); the API labels it explicitly. No provider URLs. */
export function catalogueRequests(category: Category, search: boolean, query: string, page: number): Browse[] {
  if (!Number.isInteger(page) || page < 1 || page > 500) throw new Error("Invalid catalogue page.");
  const q = query.trim().slice(0, 100);
  if (search && !q) return [];
  const kinds: ("movie" | "tv")[] = category === "anime" ? ["tv", "movie"] : category === "all" ? ["movie", "tv"] : [category === "movies" ? "movie" : "tv"];
  return kinds.map(kind => search
    ? { kind, feed: "search", query: q, page, language: "en" }
    : category === "anime"
      ? { kind, feed: "filter", genre: 16, originalLanguage: "ja", page, language: "en" }
      : { kind, feed: "trending", page, language: "en" });
}

export function combinePages(category: Category, pages: Results[]): Results {
  if (pages.some(p => !p || !Array.isArray(p.Items))) throw new Error("Invalid catalogue response.");
  // Interleave series and movie anime, retaining service ordering per feed.
  const longest = Math.max(0, ...pages.map(p => p.Items.length));
  const seen = new Set<string>();
  const items: Media[] = [];
  for (let i = 0; i < longest; i++) {
    for (const page of pages) {
      const m = page.Items[i];
      if (!m || typeof m.id !== "string" || typeof m.Name !== "string" || seen.has(m.id)) continue;
      if (category === "anime" && m.Anime !== true) continue;
      seen.add(m.id);
      items.push(m);
    }
  }
  return { Items: items, More: pages.some(p => p.More === true) };
}

export function appendUnique(old: Media[], next: Media[]): Media[] {
  const seen = new Set(old.map(m => m.id));
  return old.concat(next.filter(m => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  }));
}

/** Short-lived in-memory snapshots keep recent tabs responsive without
 * retaining an entire catalogue or persisting profile data to disk. */
export interface CatalogueSnapshot {
  category: Category;
  query: string;
  page: number;
  items: Media[];
  more: boolean;
  offset: number;
  savedAt: number;
}
export class CatalogueCache {
  private readonly entries = new Map<string, CatalogueSnapshot>();
  private generation = 0;
  get scope() { return this.generation; }
  constructor(private readonly capacity = 3, private readonly ttl = 120_000, private readonly maxItems = 120) {}
  read(key: string, now = Date.now()): CatalogueSnapshot | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (now - entry.savedAt >= this.ttl) return;
    this.entries.set(key, entry);
    return entry;
  }
  save(key: string, entry: CatalogueSnapshot, scope = this.generation) {
    if (scope !== this.generation) return;
    this.entries.delete(key);
    if (entry.items.length > this.maxItems) return;
    this.entries.set(key, {...entry});
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
  }
  scroll(key: string, offset: number, scope = this.generation) {
    if (scope !== this.generation) return;
    const entry = this.entries.get(key);
    if (entry && Number.isFinite(offset)) entry.offset = Math.max(0, offset);
  }
  discard(key: string, scope = this.generation) { if (scope === this.generation) this.entries.delete(key); }
  clear() { this.generation++; this.entries.clear(); }
}
