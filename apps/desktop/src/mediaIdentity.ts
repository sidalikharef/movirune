export type CanonicalMediaIdentity =
  | { provider: "tmdb"; parentId: string; kind: "movie" | "tv"; number: number; season?: number; episode?: number }
  | { provider: "imdb" | "anime" | "addon" | "local" | "unknown"; parentId: string; kind: "movie" | "tv"; season?: number; episode?: number };

export function canonicalMediaIdentity(rawId: string): CanonicalMediaIdentity {
  const id = rawId.trim();
  const tmdb = /^tmdb:(movie|tv):(\d+)(?::s(\d+):e(\d+))?$/i.exec(id);
  if (tmdb) {
    const kind = tmdb[1].toLowerCase() === "tv" ? "tv" : "movie";
    const number = Number(tmdb[2]);
    return {
      provider: "tmdb", kind, number, parentId: "tmdb:" + kind + ":" + number,
      season: tmdb[3] !== undefined ? Number(tmdb[3]) : undefined,
      episode: tmdb[4] !== undefined ? Number(tmdb[4]) : undefined,
    };
  }
  const seasonEpisode = /:s(\d+):e(\d+)$/i.exec(id);
  const season = seasonEpisode ? Number(seasonEpisode[1]) : undefined;
  const episode = seasonEpisode ? Number(seasonEpisode[2]) : undefined;
  const parentId = seasonEpisode ? id.slice(0, seasonEpisode.index) : id;
  if (/^tt\d{5,}$/i.test(parentId)) return { provider: "imdb", parentId, kind: "movie", season, episode };
  if (/^local:/i.test(parentId)) return { provider: "local", parentId, kind: "movie", season, episode };
  if (/^addon:/i.test(parentId)) return { provider: "addon", parentId, kind: /:(series|tv):/i.test(parentId) ? "tv" : "movie", season, episode };
  if (/^anime:/i.test(parentId)) return { provider: "anime", parentId, kind: "tv", season, episode };
  return { provider: "unknown", parentId, kind: "movie", season, episode };
}

// Live channels have their own recent-channel history, not seekable movie progress.
export function isLiveChannelId(rawId: string): boolean {
  return /^live:/i.test(rawId.trim());
}
