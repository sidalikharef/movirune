import React, { lazy, useEffect, useState, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  AccountError,
  type Accounts,
  type Browse,
  type MediaRecord,
  type Progress,
  type Results,
  type ResolvedSource,
  type Trailer,
} from "@movirune/api-client";
import { MetaBadges, TitleArt } from "@movirune/ui";
import { resumeSeconds } from "./local";
import { sourceTypeLabel, trailerUrls } from "./cinematic";
import { FloatingTrailer } from "./Trailer";
import { PlaybackLoading } from "./PlaybackLoading";
import type { PlayerStream } from "./Library";
import "./discovery.css";

type Props = {
  initialTitle?: string;
  api: Accounts;
  profile: string;
  saved: string[];
  hidden: string[];
  history: Map<string, Progress>;
  checkpoint: (
    item: string,
    progress: Pick<Progress, "position" | "duration"> & {
      series?: string;
    },
  ) => void;
  resume?: { id: string; name: string };
  toggle: (key: "saved" | "hidden", id: string) => void;
  demo: () => void;
  addons: () => void;
  onPlayerActive?: (active: boolean) => void;
  language?: string;
};
const NativePlayer = lazy(() =>
  import("./Diagnostics").then((m) => ({ default: m.Library })),
);
const feeds: [string, Browse][] = [
  ["Trending movies", { kind: "movie", feed: "trending", page: 1 }],
  ["Trending series", { kind: "tv", feed: "trending", page: 1 }],
  ["Popular movies", { kind: "movie", feed: "popular", page: 1 }],
  ["Popular series", { kind: "tv", feed: "popular", page: 1 }],
  ["In cinemas", { kind: "movie", feed: "recent", page: 1 }],
  ["Upcoming movies", { kind: "movie", feed: "upcoming", page: 1 }],
  ["Anime", { kind: "tv", feed: "filter", genre: 16, language: "ja", page: 1 }],
  ["Sports", { kind: "tv", feed: "search", query: "sport", page: 1 }],
  ["Documentaries", { kind: "movie", feed: "filter", genre: 99, page: 1 }],
  ["Kids and family", { kind: "movie", feed: "filter", genre: 10751, page: 1 }],
  ["International entertainment", { kind: "movie", feed: "filter", language: "ko", page: 1 }],
];
const key = (label: string) => "live:" + label;
const image = (path: string | undefined, wide = false) =>
  path && /^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(path)
    ? "https://image.tmdb.org/t/p/" + (wide ? "w1280" : "w342") + path
    : "";
function details(id: string, language?: string): Browse {
  const [, kind, num] = id.split(":");
  return {
    kind: kind === "tv" ? "tv" : "movie",
    feed: "details",
    id: Number(num),
    page: 1,
    ...(language ? { language } : {}),
  };
}
function usePage(api: Accounts, profile: string, q: Browse | undefined) {
  const [loaded, set] = useState<{ query: Browse; data: Results }>();
  const result = loaded && loaded.query === q ? loaded.data : undefined;
  const [error, fail] = useState("");
  const [count, reload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    set(undefined);
    fail("");
    if (q)
      api.discovery(profile, q, ctrl.signal).then(
        (data) => {
          if (!ctrl.signal.aborted) set({ query: q, data });
        },
        (e) => {
          if (!ctrl.signal.aborted)
            fail(
              e instanceof AccountError && e.status === 503
                ? "TMDB is not configured. Set TMDB_READ_TOKEN on the API server or use TVmaze in Add-ons."
                : "Discovery unavailable. Check the connection and profile access.",
            );
        },
      );
    return () => ctrl.abort();
  }, [api, profile, q, count]);
  return {
    result,
    feedback: error ? (
      <p role="alert">
        {error} <button onClick={() => reload(count + 1)}>Retry</button>
      </p>
    ) : !result ? (
      <p role="status">Loading titles…</p>
    ) : !result.Items.length ? (
      <p>No matching titles.</p>
    ) : null,
  };
}
type Open = (m: MediaRecord) => void;
function Strip({ items, open }: { items: MediaRecord[]; open: Open }) {
  return (
    <div className="rail">
      {items.map((m) => (
        <button type="button" className="poster" key={m.id} onClick={() => open(m)}>
          {image(m.Poster) ? (
            <img
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              alt=""
              src={image(m.Poster)}
            />
          ) : (
            <span className="no-art">No poster</span>
          )}
          <b>{m.Name}</b>
          <span>
            {[m.Date?.slice(0, 4), m.Language].filter(Boolean).join(" · ")}
          </span>
        </button>
      ))}
    </div>
  );
}
function Shelf({
  api,
  profile,
  query,
  title,
  open,
}: {
  api: Accounts;
  profile: string;
  query: Browse;
  title: string;
  open: Open;
}) {
  const el = useRef<HTMLElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    if (!("IntersectionObserver" in window)) {
      show(true);
      return;
    }
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        show(true);
        watcher.disconnect();
      }
    });
    watcher.observe(el.current!);
    return () => watcher.disconnect();
  }, []);
  const { feedback, result } = usePage(api, profile, visible ? query : undefined);
  return (
    <section ref={el} className="live-shelf">
      <h2>{title}</h2>
      {feedback}
      {result && <Strip items={result.Items} open={open} />}
    </section>
  );
}

type SourcesTarget = {
  name: string;
  id: string;
  kind: "movie" | "series";
  title?: string;
  episode?: string;
  overview?: string;
  logo?: string;
  backdrop?: string;
};
type Launch = {
  source: ResolvedSource;
  phase: "connecting" | "initializing" | "failed" | "cancelled";
  error?: string;
};

export default function Discovery({
  initialTitle,
  api,
  profile,
  saved,
  hidden,
  history,
  checkpoint,
  resume,
  toggle,
  demo,
  addons,
  onPlayerActive,
  language,
}: Props) {
  const [tmdbEnabled, setTmdbEnabled] = useState(true);
  useEffect(() => {
    let alive = true;
    if (typeof api.providerRegistry !== "function") return;
    void api
      .providerRegistry(profile)
      .then((r) => {
        if (alive) setTmdbEnabled(r.providers.find((p) => p.id === "tmdb")?.enabled !== false);
      })
      .catch(() => {
        if (alive) setTmdbEnabled(true);
      });
    return () => {
      alive = false;
    };
  }, [api, profile]);
  const selected = feeds.filter(([label]) => !hidden.includes(key(label)) && tmdbEnabled);
  const [query, change] = useState<Browse>();
  const [chosen, select] = useState<Browse | undefined>(() =>
    initialTitle ? details(initialTitle, language) : undefined,
  );
  const [season, pick] = useState<Browse>();
  const [slide, rotate] = useState(0);
  const [recent, remember] = useState<MediaRecord[]>([]);
  const [sourcesFor, source] = useState<SourcesTarget>();
  const [streams, setStreams] = useState<ResolvedSource[]>();
  const [streamState, setStreamState] = useState<"idle" | "loading" | "error">("idle");
  const [playMsg, setPlayMsg] = useState("");
  const [playing, setPlaying] = useState<Omit<PlayerStream, "close">>();
  const [launch, setLaunch] = useState<Launch>();
  const [trailer, setTrailer] = useState<Trailer>();
  const [expandedOverview, setExpandedOverview] = useState(false);
  const active = useRef(true);
  const opening = useRef(false);
  const ownsPlayer = useRef(false);
  const requestRef = useRef(0);
  const launchRef = useRef<Launch | undefined>(undefined);
  const trailerTrigger = useRef<HTMLButtonElement | null>(null);
  launchRef.current = launch;
  const first = selected[0];
  const current = chosen ?? query ?? first?.[1];
  const { result, feedback } = usePage(api, profile, current);
  const episodes = usePage(api, profile, season);
  const items = result?.Items ?? [];
  const hero = items[slide % Math.max(items.length, 1)];

  useEffect(() => {
    if (!resume) return;
    const kind = resume.id.startsWith("tmdb:tv:") ? "series" : "movie";
    void loadSources(resume.name, resume.id, kind, { title: resume.name });
  }, [resume?.id]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      requestRef.current += 1;
      if (ownsPlayer.current || launchRef.current)
        void invoke("playback", { action: "stop" }).catch(() => {});
    };
  }, []);

  useEffect(() => {
    setTrailer(undefined);
  }, [chosen?.id]);

  function reset() {
    requestRef.current += 1;
    opening.current = false;
    rotate(0);
    pick(undefined);
    source(undefined);
    setStreams(undefined);
    setStreamState("idle");
    setPlayMsg("");
    setLaunch(undefined);
    setTrailer(undefined);
    setExpandedOverview(false);
    window.scrollTo(0, 0);
  }
  function open(m: MediaRecord) {
    reset();
    select(details(m.id, language));
    remember((v) => [m, ...v.filter((x) => x.id !== m.id)].slice(0, 10));
  }
  async function loadSources(
    name: string,
    id: string,
    kind: "movie" | "series",
    meta: Partial<SourcesTarget> = {},
  ) {
    source({ name, id, kind, ...meta });
    setStreams(undefined);
    setStreamState("loading");
    setPlayMsg("");
    try {
      const list = await api.streams(profile, kind, id.replace(/^tmdb:/, ""));
      setStreams(list);
      setStreamState("idle");
    } catch {
      setStreamState("error");
    }
  }
  function cancelLaunch() {
    requestRef.current += 1;
    opening.current = false;
    setLaunch(undefined);
    setPlayMsg("Playback cancelled.");
    if (isTauri()) void invoke("playback", { action: "stop" }).catch(() => {});
  }
  async function play(url: string, selectedSource?: ResolvedSource) {
    if (!sourcesFor || opening.current) return;
    if (!isTauri()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const target = selectedSource ??
      streams?.find((item) => item.url === url) ?? {
        provider: "Secure source",
        name: sourcesFor.name,
        kind: "https" as const,
        url,
      };
    const request = ++requestRef.current;
    opening.current = true;
    setTrailer(undefined);
    setPlayMsg("");
    setLaunch({ source: target, phase: "connecting" });
    try {
      const start = resumeSeconds(history.get(sourcesFor.id));
      await invoke("play_stream", {
        url,
        start,
        external: localStorage.getItem("movirune:external") === "yes",
      });
      if (!active.current || request !== requestRef.current) return;
      ownsPlayer.current = true;
      setLaunch(undefined);
      setPlaying({
        id: sourcesFor.id,
        name: sourcesFor.name,
        title: sourcesFor.title ?? sourcesFor.name,
        episode: sourcesFor.episode,
        overview: sourcesFor.overview,
        logo: sourcesFor.logo,
        backdrop: sourcesFor.backdrop,
        source: target.provider + (target.detail ? " · " + target.detail : ""),
        provider: target.provider,
      });
    } catch {
      if (!active.current || request !== requestRef.current) return;
      const error =
        "Cannot open this source. Choose an HTTPS video with byte ranges and a strong ETag.";
      setPlayMsg(error);
      setLaunch({ source: target, phase: "failed", error });
    } finally {
      if (request === requestRef.current) opening.current = false;
    }
  }
  function retryLaunch() {
    const url = launch?.source.url;
    if (url) void play(url, launch.source);
  }
  function openTrailer(next: Trailer, trigger: HTMLButtonElement) {
    trailerTrigger.current = trigger;
    setTrailer(next);
  }
  function closeTrailer() {
    setTrailer(undefined);
    requestAnimationFrame(() => trailerTrigger.current?.focus());
  }

  if (playing) {
    return (
      <NativePlayer
        stream={{
          ...playing,
          close: () => {
            ownsPlayer.current = false;
            setPlaying(undefined);
          },
        }}
        onPlayerActive={onPlayerActive}
        onProgress={(id, entry) => {
          if (active.current && entry && entry.duration > 0)
            checkpoint(id, { position: entry.position, duration: entry.duration });
        }}
      />
    );
  }
  if (launch) {
    return (
      <PlaybackLoading
        title={sourcesFor?.title ?? sourcesFor?.name ?? "Playback"}
        episode={sourcesFor?.episode}
        source={launch.source.provider + (launch.source.detail ? " · " + launch.source.detail : "")}
        backdrop={sourcesFor?.backdrop}
        logo={sourcesFor?.logo}
        overview={sourcesFor?.overview}
        phase={launch.phase}
        detail={launch.error}
        onCancel={cancelLaunch}
        onRetry={launch.phase === "failed" ? retryLaunch : undefined}
      />
    );
  }
  return (
    <div className="live">
      <section>
        <div className="actions">
          <button onClick={demo}>Offline demo</button>
          <button onClick={addons}>Add-ons</button>
          <button
            onClick={() => {
              reset();
              select(undefined);
              change({ kind: "movie", feed: "popular", page: 1 });
            }}
          >
            Popular films
          </button>
          {(chosen || query) && (
            <button
              onClick={() => {
                reset();
                if (chosen) select(undefined);
                else change(undefined);
              }}
            >
              Back to discovery
            </button>
          )}
        </div>
        <p className="muted">
          Categories: Movies, TV, Anime, Documentaries, Kids and family, and International
          entertainment. Sports and personal media appear in Add-ons and Library when configured.
        </p>
        <details>
          <summary>Credits and shelf settings</summary>
          <a href="https://www.themoviedb.org/" rel="noreferrer" target="_blank">
            <img
              loading="lazy"
              width="92"
              alt="TMDB"
              referrerPolicy="no-referrer"
              src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg"
            />
          </a>
          <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          {feeds.map(([label]) => (
            <label key={label}>
              <input
                type="checkbox"
                checked={!hidden.includes(key(label))}
                onChange={() => toggle("hidden", key(label))}
              />
              {label}
            </label>
          ))}
        </details>
        {!chosen && (
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const q = String(data.get("title")).trim();
              reset();
              change({
                kind: data.get("kind") === "tv" ? "tv" : "movie",
                feed: q ? "search" : "filter",
                page: 1,
                query: q,
                year: Number(data.get("year")),
                language: String(data.get("language")).toLowerCase(),
                genre: Number(data.get("genre")),
              });
            }}
          >
            <select name="kind" aria-label="Format">
              <option value="movie">Movies</option>
              <option value="tv">TV</option>
            </select>
            <input name="title" maxLength={100} type="search" placeholder="Search titles" aria-label="Title" />
            <select name="genre" aria-label="Genre">
              <option value="0">All genres</option>
              <option value="18">Drama</option>
              <option value="35">Comedy</option>
              <option value="99">Documentary</option>
              <option value="16">Animation</option>
            </select>
            <input type="number" min="1870" max="2200" name="year" aria-label="Release year" placeholder="Year" />
            <input name="language" pattern="[a-zA-Z]{2}" maxLength={2} aria-label="Language code" placeholder="Language (en)" />
            <button>Find titles</button>
          </form>
        )}
      </section>
      {!current ? (
        <section>Enable a shelf or search for a title.</section>
      ) : feedback ? (
        <section>
          {feedback}
          {result?.More && (
            <button onClick={() => change({ ...current, page: current.page + 1 })}>
              Next page
            </button>
          )}
        </section>
      ) : (
        hero && (
          <>
            <article className="live-hero">
              {image(hero.Backdrop, true) && (
                <img
                  referrerPolicy="no-referrer"
                  className="scene"
                  alt=""
                  src={image(hero.Backdrop, true)}
                />
              )}
              <div className="hero-shade" aria-hidden="true" />
              <div className="hero-copy">
                <small>
                  {chosen ? "Title details" : query ? "Search" : first[0]} · TMDB
                </small>
                <TitleArt
                  title={hero.Name}
                  logo={image(hero.Logo, false) || undefined}
                  className="hero-title detail-title"
                />
                <MetaBadges
                  items={[
                    hero.id.startsWith("tmdb:tv:") ? "Series" : "Film",
                    hero.Date,
                    hero.Language,
                    hero.Runtime > 0 ? hero.Runtime + " min" : "",
                    hero.Rating != null
                      ? "★ " + hero.Rating.toFixed(1) + " · TMDB"
                      : "",
                    ...(hero.Genres ?? []),
                  ]}
                />
                <div className={"synopsis" + (!expandedOverview && hero.Overview.length > 240 ? " is-clamped" : "")}>
                  <p>{hero.Overview}</p>
                  {hero.Overview.length > 240 ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setExpandedOverview((value) => !value)}
                    >
                      {expandedOverview ? "Show less" : "Read more"}
                    </button>
                  ) : null}
                </div>
                <div className="actions hero-actions">
                  {!chosen && (
                    <button className="primary" onClick={() => open(hero)}>
                      View details
                    </button>
                  )}
                  {chosen && hero.id.startsWith("tmdb:tv:") && (
                    <button
                      className="primary"
                      onClick={() => {
                        const firstSeason =
                          hero.Seasons?.find((s) => s.Season > 0) ?? hero.Seasons?.[0];
                        if (firstSeason) {
                          pick({ ...details(hero.id, language), season: firstSeason.Season });
                          source(undefined);
                          setStreams(undefined);
                        }
                      }}
                    >
                      Browse episodes
                    </button>
                  )}
                  <button onClick={() => toggle("saved", hero.id)} className="secondary">
                    {saved.includes(hero.id) ? "✓ Saved" : "+ Watchlist"}
                  </button>
                  {items.length > 1 && (
                    <button onClick={() => rotate((slide + 1) % items.length)}>Next feature</button>
                  )}
                </div>
              </div>
            </article>
            <section>
              {chosen ? (
                <>
                  {hero.Cast?.length ? (
                    <div className="people">
                      <h2>Cast</h2>
                      <div className="cast-rail" role="list">
                        {hero.Cast.map((entry) => {
                          const person =
                            typeof entry === "string"
                              ? { Name: entry, Role: "" }
                              : entry;
                          return (
                            <article
                              className="person"
                              role="listitem"
                              tabIndex={0}
                              key={person.Name}
                              aria-label={person.Name + (person.Role ? ", " + person.Role : "")}
                            >
                              <div className="avatar" aria-hidden="true">
                                {(person.Name || "?").slice(0, 1)}
                              </div>
                              <b>{person.Name}</b>
                              <span>{person.Role || "Cast"}</span>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                  {hero.Crew?.length ? (
                    <p className="crew">Crew · {hero.Crew.join(", ")}</p>
                  ) : null}
                  {hero.Trailers?.length ? (
                    <div className="trailers">
                      <h2>Trailers</h2>
                      <div className="trail-rail">
                        {hero.Trailers.map((item) => (
                          <button
                            type="button"
                            key={item.Key}
                            className="trailer"
                            onClick={(event) => openTrailer(item, event.currentTarget)}
                          >
                            {trailerUrls(item).embed ? (
                              <img
                                loading="lazy"
                                alt=""
                                src={
                                  "https://i.ytimg.com/vi/" +
                                  encodeURIComponent(item.Key) +
                                  "/hqdefault.jpg"
                                }
                              />
                            ) : (
                              <span className="trailer-thumb-fallback">Trailer</span>
                            )}
                            <b>{item.Name}</b>
                            <span>{item.Site} · {item.Name.toLowerCase().includes("teaser") ? "Teaser" : "Trailer"}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {hero.Seasons?.length ? (
                    <div className="seasons">
                      <h2>Episodes</h2>
                      <div className="actions">
                        {hero.Seasons.map((s) => (
                          <button
                            key={s.Season}
                            aria-pressed={season?.season === s.Season}
                            onClick={() => {
                              source(undefined);
                              setStreams(undefined);
                              pick({ ...chosen, season: s.Season });
                            }}
                          >
                            {s.Name || "Season " + s.Season}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {season && episodes.feedback}
                  {episodes.result?.Items[0]?.Episodes?.length ? (
                    <div className="episode-rail">
                      {episodes.result.Items[0].Episodes.map((e) => {
                        const progress = history.get("tmdb:tv:" + e.ID);
                        const percent =
                          progress && progress.duration > 0
                            ? Math.max(0, Math.min(100, (progress.position / progress.duration) * 100))
                            : 0;
                        return (
                          <article className="episode" key={e.ID}>
                            {e.Still ? (
                              <img loading="lazy" alt="" src={image(e.Still, true)} />
                            ) : (
                              <div className="no-art ep-art">
                                S{e.Season} · E{e.Number}
                              </div>
                            )}
                            <div className="ep-body">
                              <small>
                                Episode {e.Number}
                                {e.Date ? " · " + e.Date : ""}
                                {e.Runtime > 0 ? " · " + e.Runtime + " min" : ""}
                              </small>
                              <b>
                                {e.Number} · {e.Name}
                              </b>
                              {e.Overview && <p>{e.Overview}</p>}
                              {progress ? (
                                <div className="episode-watch-state">
                                  <span>
                                    {progress.completed
                                      ? "Watched"
                                      : "Resume at " + resumeSeconds(progress) + "s"}
                                  </span>
                                  <span className="episode-progress" aria-hidden="true">
                                    <span style={{ width: percent + "%" }} />
                                  </span>
                                </div>
                              ) : null}
                              <button
                                onClick={() =>
                                  void loadSources(e.Name, "tmdb:tv:" + e.ID, "series", {
                                    title: hero.Name,
                                    episode:
                                      "Season " + e.Season + " · Episode " + e.Number + " · " + e.Name,
                                    overview: e.Overview,
                                    logo: image(hero.Logo, false) || undefined,
                                    backdrop: image(hero.Backdrop, true) || undefined,
                                  })
                                }
                              >
                                View sources
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : null}
                  {chosen.kind === "movie" && !sourcesFor && (
                    <button
                      className="primary"
                      onClick={() =>
                        void loadSources(hero.Name, hero.id, "movie", {
                          title: hero.Name,
                          overview: hero.Overview,
                          logo: image(hero.Logo, false) || undefined,
                          backdrop: image(hero.Backdrop, true) || undefined,
                        })
                      }
                    >
                      Find sources
                    </button>
                  )}
                  {sourcesFor && (
                    <section className="source-panel" aria-live="polite">
                      <h2>Sources · {sourcesFor.name}</h2>
                      {resumeSeconds(history.get(sourcesFor.id)) > 0 && (
                        <p className="resume-note">
                          Resume at {resumeSeconds(history.get(sourcesFor.id))} of{" "}
                          {history.get(sourcesFor.id)?.duration} seconds.
                        </p>
                      )}
                      {streamState === "loading" && (
                        <p role="status">Resolving configured providers…</p>
                      )}
                      {streamState === "error" && (
                        <p role="alert">
                          Source lookup failed.{" "}
                          <button
                            onClick={() =>
                              void loadSources(
                                sourcesFor.name,
                                sourcesFor.id,
                                sourcesFor.kind,
                                sourcesFor,
                              )
                            }
                          >
                            Retry
                          </button>
                        </p>
                      )}
                      {streamState === "idle" && streams && streams.length === 0 && (
                        <p>No authorized playable sources available.</p>
                      )}
                      {streams?.map((s, index) => (
                        <div className="source-row" key={index}>
                          <div>
                            <b>{s.provider}</b>
                            <span>
                              {s.name}
                              {s.detail ? " · " + s.detail : ""}
                              {" · "}
                              {sourceTypeLabel(s)}
                            </span>
                          </div>
                          {s.kind === "https" && s.url && /^https:\/\//.test(s.url) ? (
                            <button className="primary" onClick={() => void play(s.url!, s)}>
                              Play
                            </button>
                          ) : (
                            <small>{s.kind}</small>
                          )}
                        </div>
                      ))}
                      {playMsg && <p role="status">{playMsg}</p>}
                    </section>
                  )}
                  {hero.Related?.length ? (
                    <>
                      <h2>Related titles</h2>
                      <Strip items={hero.Related} open={open} />
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <Strip items={items} open={open} />
                  {current.page > 1 && (
                    <button
                      onClick={() => {
                        reset();
                        change({ ...current, page: current.page - 1 });
                      }}
                    >
                      Previous page
                    </button>
                  )}
                  {result?.More && (
                    <button
                      onClick={() => {
                        reset();
                        change({ ...current, page: current.page + 1 });
                      }}
                    >
                      Next page
                    </button>
                  )}
                </>
              )}
            </section>
            {!chosen &&
              !query &&
              selected
                .slice(1)
                .map(([title, shelfQuery]) => (
                  <Shelf key={title} {...{ api, profile, query: shelfQuery, title, open }} />
                ))}
          </>
        )
      )}
      {recent.length > 0 && (
        <section>
          <h2>Recently viewed</h2>
          <Strip items={recent} open={open} />
        </section>
      )}
      {trailer && hero?.Trailers?.length ? (
        <FloatingTrailer
          trailer={trailer}
          trailers={hero.Trailers}
          title={hero.Name}
          onSelect={setTrailer}
          onClose={closeTrailer}
        />
      ) : null}
    </div>
  );
}
