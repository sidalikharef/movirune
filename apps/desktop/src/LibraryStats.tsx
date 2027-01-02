import { useEffect, useState } from "react";
import { canonicalMediaIdentity, isLiveChannelId } from "./mediaIdentity";
import type { Accounts, ActivitySummary, MediaRecord } from "@movirune/api-client";

export type LibraryStatsEntry = { id: string; name?: string; position: number; duration: number; completed: boolean };

type Props = {
  api?: Accounts;
  profileId?: string;
  entries: LibraryStatsEntry[];
  mediaCache: Record<string, MediaRecord>;
  savedCount: number;
  favoritesCount: number;
  collectionsCount: number;
  onOpen: (id: string) => void;
  onBrowse: () => void;
};

function finishedLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0m";
  if (seconds < 60) return "Under a minute";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  if (hours >= 100) return Math.round(hours / 24) + "d";
  return hours > 0 ? hours + "h " + remaining + "m" : remaining + "m";
}

function entryTitle(entry: LibraryStatsEntry, mediaCache: Record<string, MediaRecord>) {
  const identity = canonicalMediaIdentity(entry.id);
  const media = mediaCache[identity.parentId] ?? mediaCache[entry.id];
  return media?.Name ?? (entry.name && !entry.name.startsWith("live:") ? entry.name : "Untitled");
}

export function LibraryStats({ api, profileId, entries, mediaCache, savedCount, favoritesCount, collectionsCount, onOpen, onBrowse }: Props) {
  const [verified, setVerified] = useState<ActivitySummary | null>(null);
  useEffect(() => {
    if (!api || !profileId) { setVerified(null); return; }
    let live = true;
    const controller = new AbortController();
    api.activitySummary(profileId, undefined, controller.signal).then((payload) => {
      if (!live || controller.signal.aborted) return;
      if (payload && typeof payload.totalSeconds === "number" && Array.isArray(payload.items)) setVerified(payload);
    }).catch(() => { /* Legacy estimates remain available when verified activity is unavailable. */ });
    return () => { live = false; controller.abort(); };
  }, [api, profileId]);
  const visible = entries.filter((entry) => !isLiveChannelId(entry.id));
  const trackedSeconds = visible.reduce((sum, entry) => {
    const duration = Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : 0;
    const position = Number.isFinite(entry.position) && entry.position > 0 ? entry.position : 0;
    if (entry.completed) return sum + (duration || position);
    return sum + Math.min(duration || position, position);
  }, 0);
  const inProgress = visible.filter((entry) => !entry.completed && entry.position > 0).length;
  const finished = visible.filter((entry) => entry.completed).length;
  const parents = new Map<string, { title: string; kind: "movie" | "tv"; seconds: number; episodes: number; genres: Set<string> }>();
  for (const entry of visible) {
    const identity = canonicalMediaIdentity(entry.id);
    const parent = parents.get(identity.parentId) ?? {
      title: entryTitle(entry, mediaCache),
      kind: identity.kind,
      seconds: 0,
      episodes: 0,
      genres: new Set<string>(),
    };
    const duration = Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : 0;
    const position = Number.isFinite(entry.position) && entry.position > 0 ? entry.position : 0;
    parent.seconds += entry.completed ? (duration || position) : Math.min(duration || position, position);
    if (identity.episode !== undefined) parent.episodes += 1;
    const media = mediaCache[identity.parentId] ?? mediaCache[entry.id];
    for (const genre of media?.Genres ?? []) if (typeof genre === "string" && genre.trim()) parent.genres.add(genre.trim());
    parents.set(identity.parentId, parent);
  }
  const libraryTitles = parents.size;
  const movieTitles = Array.from(parents.values()).filter((item) => item.kind === "movie").length;
  const seriesTitles = libraryTitles - movieTitles;
  const genreSeconds = new Map<string, number>();
  for (const item of Array.from(parents.values())) {
    const weight = Math.max(item.seconds, item.episodes * 2700, 60);
    for (const genre of Array.from(item.genres)) genreSeconds.set(genre, (genreSeconds.get(genre) ?? 0) + weight);
  }
  const topGenres = Array.from(genreSeconds.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxGenre = topGenres[0]?.[1] ?? 1;
  const finishedRows = visible.filter((entry) => entry.completed).slice(-5).reverse();
  const hasData = visible.length > 0;

  const verifiedSeconds = verified?.totalSeconds ?? 0;
  const hasVerified = Boolean(verified && verifiedSeconds > 0);
  return (
    <section className="mv-stats" aria-label="Viewing statistics">
      {verified ? (
        <section className="mv-stats-card mv-stats-verified" aria-label="Verified playback activity">
          <div className="mv-section-head"><h3>Verified playback activity</h3><small className="mv-muted">{verified.collectionEnabled ? "Recording on this profile" : "Recording disabled"}</small></div>
          {!verified.collectionEnabled && <p className="mv-stats-note">Verified activity collection is disabled in Settings → Privacy. Existing verified activity remains visible until you delete it.</p>}
          <div className="mv-stats-metrics">
            <div><span>Total verified time</span><strong>{finishedLabel(verified.totalSeconds)}</strong></div>
            <div><span>This year</span><strong>{finishedLabel(verified.yearSeconds)}</strong></div>
            <div><span>This month</span><strong>{finishedLabel(verified.monthSeconds)}</strong></div>
            <div><span>This week</span><strong>{finishedLabel(verified.weekSeconds)}</strong></div>
            <div><span>Playback sessions</span><strong>{verified.sessions}</strong></div>
            <div><span>Completed sessions</span><strong>{verified.completedSessions}</strong></div>
          </div>
          <p className="mv-stats-note">Recorded from confirmed active playback intervals with UTC timestamps. Legacy saved progress is not counted here and duplicate/retried updates never double-count.</p>
        </section>
      ) : null}
      <div className="mv-stats-wrapped">
        <div>
          <span className="mv-eyebrow">Library wrapped</span>
          <h2>{hasVerified && verified ? finishedLabel(verified.yearSeconds) + " verified this year" : hasData ? finishedLabel(trackedSeconds) + " tracked across your library" : "Start watching to build your library story"}</h2>
          <p>{hasVerified && verified ? "Verified playback activity for the current year, supplemented below by clearly labelled local estimates. No viewing analytics are shared with third parties." : "Legacy estimates calculated on this device from saved progress and cached metadata. No viewing telemetry is uploaded."}</p>
        </div>
        <div className="mv-stats-wrapped-figures">
          <div><strong>{libraryTitles}</strong><small>titles watched</small></div>
          <div><strong>{finished}</strong><small>finished</small></div>
          <div><strong>{inProgress}</strong><small>in progress</small></div>
        </div>
      </div>
      {!hasData ? (
        <div className="mv-empty-compact"><div><h3>No viewing statistics yet</h3><p>Play a movie or episode and your tracked time, genres and progress will appear here.</p><button type="button" className="mv-btn primary" onClick={onBrowse}>Browse movies</button></div></div>
      ) : (
        <div className="mv-stats-grid">
          <section className="mv-stats-card">
            <div className="mv-section-head"><h3>Library snapshot</h3></div>
            <div className="mv-stats-metrics">
              <div><span>Tracked watch time</span><strong>{finishedLabel(trackedSeconds)}</strong></div>
              <div><span>In progress</span><strong>{inProgress}</strong></div>
              <div><span>Finished</span><strong>{finished}</strong></div>
              <div><span>Movies / Series</span><strong>{movieTitles} / {seriesTitles}</strong></div>
              <div><span>Saved titles</span><strong>{savedCount}</strong></div>
              <div><span>Favorites</span><strong>{favoritesCount}</strong></div>
              <div><span>Collections</span><strong>{collectionsCount}</strong></div>
              <div><span>Metadata genres</span><strong>{genreSeconds.size}</strong></div>
            </div>
          </section>
          <section className="mv-stats-card">
            <div className="mv-section-head"><h3>Top genres</h3></div>
            {topGenres.length === 0 ? <p className="mv-stats-note">Genre statistics appear once metadata is hydrated for watched titles.</p> : (
              <div className="mv-stats-bars">
                {topGenres.map(([genre, value]) => (
                  <div className="mv-stats-bar-row" key={genre}>
                    <span>{genre}</span>
                    <div className="mv-stats-bar" role="img" aria-label={genre + ": " + Math.round(value / 60) + " tracked minutes"}><span style={{ width: Math.max(8, Math.round(value / maxGenre * 100)) + "%" }} /></div>
                    <small>{finishedLabel(value)}</small>
                  </div>
                ))}
              </div>
            )}
            <p className="mv-stats-note">Genres and durations are estimated from saved progress and cached metadata; they are not exact playback telemetry.</p>
          </section>
          <section className="mv-stats-card mv-stats-card-wide">
            <div className="mv-section-head"><h3>Recently finished</h3>{finishedRows.length > 0 && <small className="mv-muted">Latest saved completions in this library</small>}</div>
            {finishedRows.length === 0 ? <p className="mv-stats-note">Complete a title or episode to see it here.</p> : (
              <div className="mv-stats-finished">
                {finishedRows.map((entry) => {
                  const identity = canonicalMediaIdentity(entry.id);
                  const media = mediaCache[identity.parentId] ?? mediaCache[entry.id];
                  const poster = media?.Poster;
                  return (
                    <button type="button" key={entry.id} className="mv-stats-finished-row" onClick={() => onOpen(entry.id)}>
                      <span className="mv-stats-finished-art">{poster ? <img loading="lazy" decoding="async" src={poster} alt="" /> : null}</span>
                      <span><b>{entryTitle(entry, mediaCache)}</b><small>{identity.episode !== undefined ? "S" + (identity.season ?? 1) + " E" + identity.episode + " · " : ""}{finishedLabel(entry.duration || entry.position)}</small></span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
