import type { Browse, MediaRecord } from "@movirune/api-client";
import type { LocalProgress } from "./local";
import { canonicalMediaIdentity } from "./mediaIdentity";

export type RecommendationControls = {
  enabled: boolean;
  hidden: string[];
  reasons: Record<string, string>;
};
export type RecommendationMedia = MediaRecord & { _reason?: string; _shelf?: string };
export type RecommendationShelves = {
  hero?: RecommendationMedia;
  shelves: Array<{ title: string; key: string; items: RecommendationMedia[]; reason?: string }>;
  signature: string;
};

type Taste = {
  genres: Map<string, number>;
  languages: Map<string, number>;
  kinds: Map<string, number>;
  likedIds: Set<string>;
  completedIds: Set<string>;
  recent: Array<{ id: string; weight: number; media?: MediaRecord }>;
  profile: "anime" | "movies" | "series" | "mixed" | "new";
  anchorTitle?: string;
};

type Cached = { at: number; day: string; signature: string; shelves: RecommendationShelves };

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_TTL = DAY_MS;
const STORE = "movirune:recs:v1";
const CONTROLS = "movirune:recs-controls:v1";
const MIN_POSITION = 30;

function now() { return Date.now(); }
function dayKey(ts = now()) { return new Date(ts).toISOString().slice(0, 10); }
function clamp(v: number, min: number, max: number) { return Math.max(min, Math.min(max, v)); }

export function defaultControls(): RecommendationControls {
  return { enabled: true, hidden: [], reasons: {} };
}
export function loadControls(scope: string): RecommendationControls {
  try {
    const raw = localStorage.getItem(CONTROLS + ":" + scope);
    if (!raw) return defaultControls();
    const parsed = JSON.parse(raw) as Partial<RecommendationControls>;
    const reasonsEntries = parsed.reasons && typeof parsed.reasons === "object" ? Object.entries(parsed.reasons).filter(([, v]) => typeof v === "string").slice(0, 1000) : [];
    const reasons: Record<string, string> = {};
    for (const [k, v] of reasonsEntries) reasons[k] = String(v);
    return {
      enabled: parsed.enabled !== false,
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden.filter((v): v is string => typeof v === "string").slice(0, 1000) : [],
      reasons,
    };
  } catch { return defaultControls(); }
}
export function saveControls(scope: string, controls: RecommendationControls) {
  try { localStorage.setItem(CONTROLS + ":" + scope, JSON.stringify({ enabled: controls.enabled, hidden: controls.hidden.slice(0, 1000), reasons: controls.reasons })); } catch { /* ignore */ }
}

function cacheKey(scope: string) { return STORE + ":" + scope; }
function loadCache(scope: string): Cached | null {
  try {
    const raw = localStorage.getItem(cacheKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cached;
    if (!parsed || typeof parsed.at !== "number" || !parsed.shelves) return null;
    return parsed;
  } catch { return null; }
}
function saveCache(scope: string, cached: Cached) {
  try { localStorage.setItem(cacheKey(scope), JSON.stringify(cached)); } catch { /* ignore */ }
}
export function clearRecommendationCache(scope: string) { try { localStorage.removeItem(cacheKey(scope)); } catch { /* ignore */ } }

function progressEntries(history: Array<{ id: string } & LocalProgress>): Array<{ id: string; progress: LocalProgress; identity: ReturnType<typeof canonicalMediaIdentity> }> {
  return history
    .filter((entry) => entry && typeof entry.id === "string")
    .map((entry) => ({ id: entry.id, progress: entry, identity: canonicalMediaIdentity(entry.id) }))
    .filter((entry) => entry.identity.provider === "tmdb");
}

function meaningful(entry: { progress: LocalProgress }) {
  const p = entry.progress;
  if (p.completed) return true;
  if (!Number.isFinite(p.position) || !Number.isFinite(p.duration) || p.duration <= 0) return false;
  if (p.position < MIN_POSITION) return false;
  const ratio = p.position / p.duration;
  // ignore accidental playback / very short sessions
  return ratio >= 0.08 || p.position >= 180;
}

export function historySignature(history: Array<{ id: string } & LocalProgress>, controls: RecommendationControls, savedIds: string[] = [], favoriteIds: string[] = []) {
  const meaningfulEntries = progressEntries(history).filter(meaningful);
  const kinds: Record<string, number> = {};
  for (const entry of meaningfulEntries) kinds[entry.identity.kind] = (kinds[entry.identity.kind] ?? 0) + 1;
  const top = meaningfulEntries.slice(-12).map((e) => e.identity.parentId).join(",");
  const savedSig = savedIds.slice(-10).map((id) => canonicalMediaIdentity(id).parentId).join(",");
  const favSig = favoriteIds.slice(-10).map((id) => canonicalMediaIdentity(id).parentId).join(",");
  return [controls.enabled ? "on" : "off", controls.hidden.length, meaningfulEntries.length, kinds.movie ?? 0, kinds.tv ?? 0, top, savedSig, favSig].join("|");
}

function addWeight(map: Map<string, number>, key: string | undefined, amount: number) {
  if (!key) return;
  const normalized = key.trim().toLowerCase();
  if (!normalized) return;
  map.set(normalized, (map.get(normalized) ?? 0) + amount);
}

export function buildTaste(history: Array<{ id: string } & LocalProgress>, known: Record<string, MediaRecord>, savedIds: string[] = [], favoriteIds: string[] = []): Taste {
  const genres = new Map<string, number>();
  const languages = new Map<string, number>();
  const kinds = new Map<string, number>();
  const likedIds = new Set<string>();
  const completedIds = new Set<string>();
  const items = progressEntries(history).filter(meaningful);
  const bySeries = new Map<string, { weight: number; last: number; media?: MediaRecord; kind: "movie" | "tv" }>();
  const recent: Array<{ id: string; weight: number; media?: MediaRecord; ts: number }> = [];

  items.forEach((entry, index) => {
    const recency = 0.45 + (index + 1) / Math.max(1, items.length); // recent more weight
    const ratio = entry.progress.duration > 0 ? clamp(entry.progress.position / entry.progress.duration, 0, 1) : 0;
    const completed = Boolean(entry.progress.completed || ratio >= 0.9);
    const base = (completed ? 2.2 : 1) + Math.min(1.2, ratio * 1.5);
    const weight = base * recency;
    const parent = entry.identity.parentId;
    const media = known[parent];
    if (completed) completedIds.add(parent);
    likedIds.add(parent);
    const current = bySeries.get(parent);
    const next = { weight: (current?.weight ?? 0) + weight, last: index, media: media ?? current?.media, kind: entry.identity.kind };
    bySeries.set(parent, next);
    recent.push({ id: parent, weight, media, ts: index });
  });

  // aggregate episodic history by series so long series do not dominate
  const seriesEntries = Array.from(bySeries.entries());
  const maxSeriesWeight = Math.max(1, ...seriesEntries.map(([, v]) => v.weight));
  for (const [id, value] of seriesEntries) {
    const normalizedSeriesWeight = 0.8 + (value.weight / maxSeriesWeight) * 1.8;
    addWeight(kinds, value.kind, normalizedSeriesWeight);
    const media = value.media;
    if (media) {
      for (const genre of media.Genres ?? []) addWeight(genres, genre, normalizedSeriesWeight);
      addWeight(languages, media.Language, normalizedSeriesWeight * 0.8);
      if (media.Anime) addWeight(genres, "anime", normalizedSeriesWeight * 1.2);
    } else {
      // fallback: use id kind
      if (id.includes(":tv:")) addWeight(kinds, "tv", normalizedSeriesWeight * 0.5);
    }
  }

  const movieScore = kinds.get("movie") ?? 0;
  const tvScore = kinds.get("tv") ?? 0;
  const animeScore = genres.get("anime") ?? 0;
  let profile: Taste["profile"] = "new";
  if (seriesEntries.length === 0) profile = "new";
  else if (animeScore >= Math.max(movieScore, tvScore) * 0.8 && animeScore > 1.2) profile = "anime";
  else if (movieScore > tvScore * 1.3) profile = "movies";
  else if (tvScore > movieScore * 1.3) profile = "series";
  else profile = "mixed";

  for (const rawId of [...savedIds, ...favoriteIds]) {
    const id = canonicalMediaIdentity(rawId).parentId;
    if (!id) continue;
    likedIds.add(id);
    const media = known[id];
    if (media) {
      for (const genre of media.Genres ?? []) addWeight(genres, genre, 0.35);
      addWeight(languages, media.Language, 0.2);
      addWeight(kinds, mediaKind(media), 0.25);
      if (media.Anime) addWeight(genres, "anime", 0.3);
    }
  }
  const recentSorted = recent.sort((a, b) => b.ts - a.ts).filter((item, i, arr) => arr.findIndex((x) => x.id === item.id) === i).slice(0, 8);
  const anchor = recentSorted.find((item) => item.media?.Name)?.media;
  // recompute profile after saved/favorites influence
  const movieScore2 = kinds.get("movie") ?? 0;
  const tvScore2 = kinds.get("tv") ?? 0;
  const animeScore2 = genres.get("anime") ?? 0;
  let profile2: Taste["profile"] = profile;
  if (seriesEntries.length === 0 && savedIds.length === 0 && favoriteIds.length === 0) profile2 = "new";
  else if (animeScore2 >= Math.max(movieScore2, tvScore2) * 0.8 && animeScore2 > 1.2) profile2 = "anime";
  else if (movieScore2 > tvScore2 * 1.3) profile2 = "movies";
  else if (tvScore2 > movieScore2 * 1.3) profile2 = "series";
  else profile2 = "mixed";
  return { genres, languages, kinds, likedIds, completedIds, recent: recentSorted.map(({ id, weight, media }) => ({ id, weight, media })), profile: profile2, anchorTitle: anchor?.Name };
}

function topKeys(map: Map<string, number>, limit: number): string[] {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}

function mediaKind(media: MediaRecord): "movie" | "tv" {
  return (((media as unknown as { Type?: string }).Type === "series") || media.id.includes(":tv:")) ? "tv" : "movie";
}

function qualityPopularity(media: MediaRecord) {
  const rating = typeof media.Rating === "number" ? clamp(media.Rating / 10, 0, 1) : 0.35;
  const popularityValue = (media as unknown as { Popularity?: number }).Popularity;
  const popularity = typeof popularityValue === "number" ? clamp(Math.log10(popularityValue + 1) / 3, 0, 1) : 0.3;
  return rating * 0.65 + popularity * 0.35;
}

function freshness(media: MediaRecord) {
  const raw = media.Date || (media as unknown as { Year?: string }).Year || "";
  const year = Number(String(raw).slice(0, 4));
  if (!Number.isFinite(year) || year < 1900) return 0.3;
  const age = Math.max(0, new Date().getFullYear() - year);
  if (age <= 1) return 1;
  if (age <= 3) return 0.8;
  if (age <= 8) return 0.55;
  return 0.25;
}

function genreSimilarity(media: MediaRecord, taste: Taste) {
  const genres = (media.Genres ?? []).map((g) => g.toLowerCase());
  if (!genres.length) return 0;
  let score = 0;
  let max = 0;
  for (const genre of genres) {
    const w = taste.genres.get(genre) ?? 0;
    score += w;
    max = Math.max(max, w);
  }
  if (media.Anime) score += (taste.genres.get("anime") ?? 0) * 0.8;
  const denom = Math.max(1, ...Array.from(taste.genres.values()));
  return clamp((score / (genres.length * denom)) * 0.7 + (max / denom) * 0.3, 0, 1);
}

function recentSimilarity(media: MediaRecord, taste: Taste, relatedPools: Record<string, MediaRecord[]>) {
  let score = 0;
  let total = 0;
  for (const recent of taste.recent.slice(0, 5)) {
    total += recent.weight;
    const pool = relatedPools[recent.id] ?? [];
    if (pool.some((item) => item.id === media.id)) score += recent.weight;
    const recentMedia = recent.media;
    if (recentMedia) {
      const overlap = overlapCount(recentMedia.Genres ?? [], media.Genres ?? []);
      score += recent.weight * clamp(overlap / Math.max(1, (recentMedia.Genres ?? []).length), 0, 1) * 0.5;
      if (recentMedia.Language && media.Language && recentMedia.Language === media.Language) score += recent.weight * 0.1;
    }
  }
  return total > 0 ? clamp(score / total, 0, 1) : 0;
}

function overlapCount(a: string[], b: string[]) {
  const set = new Set(a.map((v) => v.toLowerCase()));
  let count = 0;
  for (const value of b) if (set.has(value.toLowerCase())) count++;
  return count;
}

function preferenceFit(media: MediaRecord, taste: Taste) {
  const kind = mediaKind(media);
  const kindWeight = taste.kinds.get(kind) ?? 0;
  const kindTotal = (taste.kinds.get("movie") ?? 0) + (taste.kinds.get("tv") ?? 0) || 1;
  const kindScore = kindWeight / kindTotal;
  const langWeight = media.Language ? (taste.languages.get(media.Language.toLowerCase()) ?? 0) : 0;
  const langTotal = Math.max(1, ...Array.from(taste.languages.values()), 1);
  const langScore = langWeight > 0 ? langWeight / langTotal : 0.25;
  let score = kindScore * 0.75 + langScore * 0.25;
  if (taste.profile === "anime" && media.Anime) score += 0.25;
  return clamp(score, 0, 1);
}

export function explainRecommendation(media: MediaRecord, taste: Taste): string {
  if (media.Anime && taste.profile === "anime") return "Because you watch anime";
  const matched = (media.Genres ?? []).find((genre) => (taste.genres.get(genre.toLowerCase()) ?? 0) > 0.8);
  if (matched) return `Because you like ${matched}`;
  if (taste.anchorTitle) return `Similar to ${taste.anchorTitle}`;
  return "Recommended for this profile";
}

function scoreMedia(media: MediaRecord, taste: Taste, relatedPools: Record<string, MediaRecord[]>, controls: RecommendationControls): number {
  const id = canonicalMediaIdentity(media.id).parentId;
  if (controls.hidden.includes(id)) return -Infinity;
  if (taste.likedIds.has(id) && taste.completedIds.has(id)) return -0.2; // reduce completed repetition
  if (taste.likedIds.has(id)) return -0.05;
  const genre = genreSimilarity(media, taste);
  const similar = recentSimilarity(media, taste, relatedPools);
  const pref = preferenceFit(media, taste);
  const quality = qualityPopularity(media);
  const fresh = freshness(media);
  // 30% genre/theme, 25% similarity to recently watched, 20% preferred type/language, 15% quality/popularity, 10% freshness/diversity
  return genre * 0.30 + similar * 0.25 + pref * 0.20 + quality * 0.15 + fresh * 0.10;
}

function dedupe(items: MediaRecord[], seen = new Set<string>()) {
  const out: MediaRecord[] = [];
  for (const item of items) {
    const id = canonicalMediaIdentity(item.id).parentId;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

async function safeBrowse(api: { publicDiscovery: (req: Browse, signal?: AbortSignal) => Promise<{ Items: MediaRecord[] }>; discovery?: (profile: string, req: Browse, signal: AbortSignal) => Promise<{ Items: MediaRecord[] }> }, profile: string | undefined, req: Browse, signal: AbortSignal): Promise<MediaRecord[]> {
  try {
    const result = profile && api.discovery ? await api.discovery(profile, req, signal) : await api.publicDiscovery(req, signal);
    return Array.isArray(result?.Items) ? result.Items : [];
  } catch {
    return [];
  }
}

export async function buildRecommendations(opts: {
  api: { publicDiscovery: (req: Browse, signal?: AbortSignal) => Promise<{ Items: MediaRecord[] }>; discovery?: (profile: string, req: Browse, signal: AbortSignal) => Promise<{ Items: MediaRecord[] }> };
  profile?: string;
  history: Array<{ id: string } & LocalProgress>;
  known: Record<string, MediaRecord>;
  savedIds?: string[];
  favoriteIds?: string[];
  controls: RecommendationControls;
  language: string;
  kids?: boolean;
  signal?: AbortSignal;
}): Promise<RecommendationShelves> {
  const controls = opts.controls ?? defaultControls();
  const taste = buildTaste(opts.history, opts.known, opts.savedIds ?? [], opts.favoriteIds ?? []);
  const signature = historySignature(opts.history, controls);
  if (!controls.enabled) return { shelves: [], signature };

  const seen = new Set<string>(controls.hidden);
  for (const id of taste.likedIds) seen.add(id); // avoid repeats by default; completed handled by score too
  const relatedPools: Record<string, MediaRecord[]> = {};
  const recentSeeds = taste.recent.slice(0, 3);
  const anchorItems: MediaRecord[] = [];
  for (const seed of recentSeeds) {
    const identity = canonicalMediaIdentity(seed.id);
    if (identity.provider !== "tmdb") continue;
    const details = await safeBrowse(opts.api, opts.profile, { kind: identity.kind, feed: "details", id: identity.number, page: 1, language: opts.language }, opts.signal ?? new AbortController().signal);
    const media = details[0];
    if (media) {
      anchorItems.push(media);
      const related = (media.Related ?? []).filter(Boolean);
      relatedPools[seed.id] = related;
    }
  }

  const topGenres = topKeys(taste.genres, 3);
  const genreMap: Record<string, number> = { action: 28, adventure: 12, animation: 16, comedy: 35, crime: 80, documentary: 99, drama: 18, family: 10751, fantasy: 14, history: 36, horror: 27, music: 10402, mystery: 9648, romance: 10749, "science fiction": 878, thriller: 53, war: 10752, western: 37, "action & adventure": 10759, "sci-fi & fantasy": 10765 };
  const primaryKind: "movie" | "tv" = taste.profile === "movies" ? "movie" : taste.profile === "series" || taste.profile === "anime" ? "tv" : ((taste.kinds.get("tv") ?? 0) > (taste.kinds.get("movie") ?? 0) ? "tv" : "movie");
  const secondaryKind: "movie" | "tv" = primaryKind === "movie" ? "tv" : "movie";

  const candidates: MediaRecord[] = [];
  const push = (items: MediaRecord[]) => { for (const item of dedupe(items)) candidates.push(item); };

  for (const [seedId, pool] of Object.entries(relatedPools)) push(pool.map((item) => ({ ...item, _reason: `Because you watched ${taste.recent.find((r) => r.id === seedId)?.media?.Name ?? "this"}` } as RecommendationMedia)));

  for (const genre of topGenres) {
    const genreId = genreMap[genre];
    const anime = genre === "anime" || taste.profile === "anime";
    if (anime) {
      push(await safeBrowse(opts.api, opts.profile, { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20, page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
      push(await safeBrowse(opts.api, opts.profile, { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
    } else if (genreId) {
      push(await safeBrowse(opts.api, opts.profile, { kind: primaryKind, feed: "filter", genre: genreId, sort: "popularity.desc", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
      if (taste.profile === "mixed") push(await safeBrowse(opts.api, opts.profile, { kind: secondaryKind, feed: "filter", genre: genreId, sort: "popularity.desc", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
    }
  }

  // trending/new releases matching established interests (not repeated same global first page as only source)
  push(await safeBrowse(opts.api, opts.profile, { kind: primaryKind, feed: "trending_day", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
  push(await safeBrowse(opts.api, opts.profile, { kind: primaryKind, feed: "recent", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
  if (taste.profile === "mixed" || taste.profile === "new") {
    push(await safeBrowse(opts.api, opts.profile, { kind: secondaryKind, feed: "trending_day", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
  }
  if (taste.profile === "anime") {
    push(await safeBrowse(opts.api, opts.profile, { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", from: `${new Date().getFullYear() - 1}-01-01`, sort: "popularity.desc", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal));
  }

  const uniqueCandidates = dedupe(candidates).filter((item) => {
    const id = canonicalMediaIdentity(item.id).parentId;
    if (controls.hidden.includes(id)) return false;
    if (opts.kids) {
      const rating = (item as unknown as { Rating?: number }).Rating;
      // conservative Kids filter: keep anime/family/animation and PG-ish metadata when known
      const genres = (item.Genres ?? []).map((g) => g.toLowerCase());
      const adultGenre = genres.some((g) => ["horror", "thriller", "crime", "war"].includes(g));
      if (adultGenre) return false;
      if (typeof rating === "number" && rating > 0 && rating < 5 && genres.includes("horror")) return false;
    }
    return true;
  });

  const scored = uniqueCandidates
    .map((item) => ({ item, score: scoreMedia(item, taste, relatedPools, controls) }))
    .filter((entry) => entry.score > -0.05)
    .sort((a, b) => b.score - a.score);
  const picked: RecommendationMedia[] = [];
  const pickedIds = new Set<string>();
  for (const entry of scored) {
    const id = canonicalMediaIdentity(entry.item.id).parentId;
    if (pickedIds.has(id) || taste.completedIds.has(id)) continue;
    pickedIds.add(id);
    picked.push({ ...entry.item, _reason: explainRecommendation(entry.item, taste) });
    if (picked.length >= 36) break;
  }

  // small discovery slot (10%) for new interests
  const discoveryPool = dedupe(await safeBrowse(opts.api, opts.profile, { kind: taste.profile === "movies" ? "tv" : "movie", feed: "trending", page: 1, language: opts.language }, opts.signal ?? new AbortController().signal))
    .filter((item) => {
      const id = canonicalMediaIdentity(item.id).parentId;
      if (pickedIds.has(id) || controls.hidden.includes(id) || taste.likedIds.has(id)) return false;
      if (opts.kids) {
        const genres = (item.Genres ?? []).map((g) => g.toLowerCase());
        if (genres.some((g) => ["horror", "thriller", "crime", "war"].includes(g))) return false;
      }
      return true;
    });
  const discoveryPick = discoveryPool.slice(0, 4).map((item) => ({ ...item, _reason: "Something different you may like" }));

  const shelves: RecommendationShelves["shelves"] = [];
  const used = new Set<string>();
  const addShelf = (title: string, key: string, items: RecommendationMedia[], reason?: string) => {
    const filtered = items.filter((item) => {
      const id = canonicalMediaIdentity(item.id).parentId;
      if (!id || used.has(id) || controls.hidden.includes(id)) return false;
      used.add(id);
      return true;
    }).slice(0, 12);
    if (filtered.length) shelves.push({ title, key, items: filtered, reason });
  };

  const forYou = picked.slice(0, 12);
  addShelf("Recommended for You", "for-you", forYou, "Based on your recent viewing and saved interests");

  if (anchorItems[0]) {
    const anchor = anchorItems[0];
    const related = dedupe((relatedPools[canonicalMediaIdentity(anchor.id).parentId] ?? []).concat([]))
      .filter((item) => !controls.hidden.includes(canonicalMediaIdentity(item.id).parentId))
      .map((item) => ({ ...item, _reason: `Because you watched ${anchor.Name}` }));
    addShelf(`Because You Watched ${anchor.Name}`, "because-" + anchor.id, related, `Similar to ${anchor.Name}`);
  }

  const topGenre = topGenres[0];
  if (topGenre) {
    const genreLabel = topGenre === "science fiction" ? "Sci-Fi" : topGenre.replace(/\b\w/g, (m) => m.toUpperCase());
    const genreItems = picked.filter((item) => (item.Genres ?? []).some((g) => g.toLowerCase() === topGenre) || (topGenre === "anime" && item.Anime));
    addShelf(taste.profile === "anime" ? "More Anime for You" : `Popular in ${genreLabel}`, "genre-" + topGenre, genreItems, `Because you watch ${genreLabel}`);
  }

  const newReleases = picked.filter((item) => freshness(item) >= 0.8).map((item) => ({ ...item, _reason: "New release matching your interests" }));
  addShelf("New Releases for You", "new-releases", newReleases, "Recent titles matching your tastes");

  const watchlistIds = [...(opts.savedIds ?? []), ...(opts.favoriteIds ?? [])].map((id) => canonicalMediaIdentity(id).parentId).filter((id) => id && !taste.completedIds.has(id) && !controls.hidden.includes(id));
  const watchlistItems = watchlistIds.map((id) => opts.known[id]).filter((item): item is MediaRecord => Boolean(item)).map((item) => ({ ...item, _reason: "From your watchlist/favorites" }));
  addShelf("From Your Watchlist", "from-watchlist", watchlistItems, "Saved titles you may want to watch next");

  if (discoveryPick.length) addShelf("Something Different", "something-different", discoveryPick, "A small mix outside your usual picks");

  const trendingMatched = picked.filter((item) => !used.has(canonicalMediaIdentity(item.id).parentId)).slice(0, 12).map((item) => ({ ...item, _reason: item._reason ?? "Popular now and close to your tastes" }));
  addShelf("Trending in Your Interests", "trending-fit", trendingMatched, "Trending now, filtered for this profile");

  const hero = forYou[0] ?? picked[0] ?? anchorItems[0];
  return { hero, shelves, signature };
}

export async function getRecommendations(opts: {
  scope: string;
  api: { publicDiscovery: (req: Browse, signal?: AbortSignal) => Promise<{ Items: MediaRecord[] }>; discovery?: (profile: string, req: Browse, signal: AbortSignal) => Promise<{ Items: MediaRecord[] }> };
  profile?: string;
  history: Array<{ id: string } & LocalProgress>;
  known: Record<string, MediaRecord>;
  savedIds?: string[];
  favoriteIds?: string[];
  controls: RecommendationControls;
  language: string;
  kids?: boolean;
  force?: boolean;
  signal?: AbortSignal;
}): Promise<RecommendationShelves> {
  const signature = historySignature(opts.history, opts.controls, opts.savedIds ?? [], opts.favoriteIds ?? []);
  const cached = loadCache(opts.scope);
  const today = dayKey();
  if (!opts.force && cached && cached.signature === signature && cached.day === today && (now() - cached.at) < CACHE_TTL) {
    return cached.shelves;
  }
  const shelves = await buildRecommendations(opts);
  saveCache(opts.scope, { at: now(), day: today, signature, shelves });
  return shelves;
}
