import { useEffect, useState } from "react";
import { canonicalMediaIdentity, isLiveChannelId } from "./mediaIdentity";
import type { Accounts, ActivitySummary, MediaRecord } from "@movirune/api-client";

export type LibraryStatsEntry = { id: string; name?: string; position: number; duration: number; completed: boolean };

type Props = {
  api?: Accounts;
  profileId?: string;
  profileName?: string;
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

export function LibraryStats({ api, profileId, profileName, entries, mediaCache, savedCount, favoritesCount, collectionsCount, onOpen, onBrowse }: Props) {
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
  const currentYear = new Date().getFullYear();
  const currentYearLabel = String(currentYear);
  const yearMonths = (verified?.months ?? []).filter((item) => item.month.startsWith(currentYearLabel + "-") && item.seconds > 0);
  const activeMonth = yearMonths.reduce<{ month: string; seconds: number } | null>((best, item) => !best || item.seconds > best.seconds ? item : best, null);
  const yearItemRows = (verified?.items ?? []).filter((item) => item.yearSeconds > 0).map((item) => {
    const identity = canonicalMediaIdentity(item.item);
    const parent = "parentId" in identity ? identity.parentId : item.item;
    const media = mediaCache[parent] ?? mediaCache[item.item];
    return { item: item.item, parent, mediaKind: item.mediaKind, seconds: item.yearSeconds, completedSessions: item.yearCompletedSessions, media, identity, title: media?.Name ?? ("Media " + parent.split(":").slice(-1)[0]) };
  }).sort((a, b) => b.seconds - a.seconds);
  const yearWeighted = new Map<string, number>();
  const genreWeighted = new Map<string, number>();
  for (const row of yearItemRows) {
    if (row.media?.Language) yearWeighted.set(row.media.Language.toUpperCase(), (yearWeighted.get(row.media.Language.toUpperCase()) ?? 0) + row.seconds);
    for (const genre of row.media?.Genres ?? []) if (typeof genre === "string" && genre.trim()) genreWeighted.set(genre.trim(), (genreWeighted.get(genre.trim()) ?? 0) + row.seconds);
  }
  const topYearLanguages = Array.from(yearWeighted.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const topYearGenres = Array.from(genreWeighted.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const yearMovieCompletions = (verified?.items ?? []).reduce((sum, item) => sum + (item.mediaKind === "movie" ? item.yearCompletedSessions : 0), 0);
  const yearEpisodeCompletions = (verified?.items ?? []).reduce((sum, item) => sum + (item.mediaKind === "episode" ? item.yearCompletedSessions : 0), 0);
  const activeMonthLabel = activeMonth ? (() => { try { return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(activeMonth.month + "-01T00:00:00Z")); } catch { return activeMonth.month; } })() : "No verified activity yet";
  function exportWrapped() {
    const payload = {
      schema: "movirune-wrapped-v2",
      exportedAt: new Date().toISOString(),
      profile: profileName ?? null,
      year: currentYear,
      verifiedActivity: verified ? {
        totalSeconds: verified.totalSeconds,
        yearSeconds: verified.yearSeconds,
        weekSeconds: verified.weekSeconds,
        monthSeconds: verified.monthSeconds,
        sessions: verified.sessions,
        completedSessions: verified.completedSessions,
        yearSessions: verified.yearSessions,
        yearCompletedSessions: verified.yearCompletedSessions,
        streakDays: verified.streakDays,
        currentStreakDays: verified.currentStreakDays,
        months: verified.months,
        legacyIncluded: false,
      } : null,
      legacyEstimates: hasData ? {
        trackedSeconds,
        titles: libraryTitles,
        finished,
        inProgress,
        movieTitles,
        seriesTitles,
        incompleteHistory: true,
      } : null,
      note: "Verified activity contains confirmed playback intervals with UTC timestamps. Legacy saved progress estimates exclude historical timestamps and are labelled separately.",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "movirune-wrapped-" + currentYear + (profileName ? "-" + profileName.replace(/[^A-Za-z0-9_-]+/g, "-") : "") + ".json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }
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
      {verified ? (
        <section className="mv-wrapped-v2" aria-label={"Wrapped " + currentYear}>
          <div className="mv-wrapped-v2-head">
            <div><span className="mv-eyebrow">Wrapped {currentYear}</span><h2>Your year in cinema</h2><p className="mv-muted">{hasVerified ? "Verified playback activity recorded this year. Legacy and incomplete history is never folded into these totals." : "No verified playback intervals recorded this year yet. Legacy estimates below remain separate labels."}</p></div>
            <button type="button" className="mv-btn compact" onClick={exportWrapped}>Export Wrapped JSON</button>
          </div>
          <div className="mv-wrapped-v2-grid">
            <div className="mv-wrapped-stat"><span>Verified time this year</span><strong>{finishedLabel(verified.yearSeconds)}</strong><small>{verified.yearSessions} session{verified.yearSessions === 1 ? "" : "s"} · {verified.yearCompletedSessions} completed</small></div>
            <div className="mv-wrapped-stat"><span>Movies / episodes completed</span><strong>{yearMovieCompletions} / {yearEpisodeCompletions}</strong><small>Verified completed sessions this year</small></div>
            <div className="mv-wrapped-stat"><span>Most active month</span><strong>{activeMonthLabel}</strong><small>{activeMonth ? finishedLabel(activeMonth.seconds) + " recorded" : "No verified activity yet"}</small></div>
            <div className="mv-wrapped-stat"><span>Longest verified streak</span><strong>{verified.streakDays} day{verified.streakDays === 1 ? "" : "s"}</strong><small>Days with at least 60s confirmed playback</small></div>
            <div className="mv-wrapped-stat mv-wrapped-stat-wide"><span>Favorite genres</span>{topYearGenres.length ? <div className="mv-wrapped-chips">{topYearGenres.map(([genre, seconds]) => <span className="mv-chip" key={genre}>{genre} · {finishedLabel(seconds)}</span>)}</div> : <small>Metadata pending for verified titles.</small>}</div>
            <div className="mv-wrapped-stat mv-wrapped-stat-wide"><span>Favorite languages</span>{topYearLanguages.length ? <div className="mv-wrapped-chips">{topYearLanguages.map(([language, seconds]) => <span className="mv-chip" key={language}>{language} · {finishedLabel(seconds)}</span>)}</div> : <small>Metadata pending for verified titles.</small>}</div>
          </div>
          {yearItemRows.length > 0 && <div className="mv-wrapped-top"><h3>Most watched verified titles this year</h3><div className="mv-wrapped-titles">{yearItemRows.slice(0, 6).map((row) => <button type="button" key={row.item} className="mv-wrapped-title-row" onClick={() => onOpen(row.parent)}>{row.media?.Poster ? <img loading="lazy" decoding="async" src={row.media.Poster} alt="" /> : <span className="mv-wrapped-title-fallback" />}<span><b>{row.title}</b><small>{row.mediaKind}{row.identity.episode !== undefined ? " · S" + (row.identity.season ?? 1) + " E" + row.identity.episode : ""} · {finishedLabel(row.seconds)}</small></span></button>)}</div></div>}
        </section>
      ) : null}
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
