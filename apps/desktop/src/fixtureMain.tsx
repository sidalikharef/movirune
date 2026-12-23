import type { Identity } from "./Account";
import { persistGuest, loadGuest, type Guest } from "./local";
import { AccountError, type Change } from "@movirune/api-client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import React, { lazy, Suspense, useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { demo } from "../../../packages/api-client/demo";
import type { Title, Shelf, Source } from "@movirune/types";
import { Brand, MetaBadges, TitleArt } from "@movirune/ui";
import {
  ContinueWatchingShelf,
  FloatingResumeCard,
  Hero,
  MediaRail,
} from "./CinematicHome";
import {
  nextIndex,
  selectContinueWatching,
  type ContinueWatchingEntry,
} from "./cinematic";
const Library = lazy(() =>
  import("./Diagnostics").then((m) => ({ default: m.Library })),
);
const Diagnostics = lazy(() =>
  import("./Diagnostics").then((m) => ({ default: m.Diagnostics })),
);
import "./style.css";

const Account = lazy(() =>
  import("./Account").then((m) => ({ default: m.Account })),
);
const Addons = lazy(() =>
  import("./Addons").then((m) => ({ default: m.Addons })),
);
const Discovery = lazy(() => import("./Discovery"));
const icons = {
  Home: "M3 10L12 3l9 7v11h-6v-7H9v7H3z",
  Discover: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M16 8l-3 6-5 2 3-6z",
  Search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  Movies: "M3 7l17-4 1 4-18 4v10h18V11H3zM8 6l3 3m3-4 3 3",
  Series: "M3 5h18v13H3zM8 21h8",
  Library: "M4 4v16M9 4v16M14 4l6 16",
  Watchlist: "M6 3h12v18l-6-4-6 4z",
  "Continue Watching": "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  "Add-ons": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  Settings: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z",
  Profiles: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  Diagnostics: "M2 12h5l3-9 4 18 3-9h5",
};
type Page = keyof typeof icons;
type Catalogue = Awaited<ReturnType<typeof demo.catalogue>>;
const pages = Object.keys(icons) as Page[];
const empty = {
  "Continue Watching": "No playback progress on this device.",
};
const resumeDismissKey = "movirune:resume-card-dismissed";

function readDismissed(): string[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(resumeDismissKey) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string").slice(-32)
      : [];
  } catch {
    return [];
  }
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

function Synopsis({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 220;
  return (
    <div className={"synopsis" + (long && !expanded ? " is-clamped" : "")}>
      <p className="overview">{text}</p>
      {long ? (
        <button type="button" className="text-button" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Show less" : "Read more"}
        </button>
      ) : null}
    </div>
  );
}

function Sources({ id }: { id: string }) {
  const [list, set] = useState<Source[]>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    demo
      .sources(id)
      .then((x) => {
        if (active) set(x);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);
  return (
    <section aria-live="polite">
      <h2>Available sources</h2>
      {error ? (
        <button
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          Source check failed · Retry
        </button>
      ) : !list ? (
        <p>Checking…</p>
      ) : !list.length ? (
        <p>
          No playable sources. This fictional catalogue contains metadata only.
        </p>
      ) : (
        list.map((s) => (
          <p key={s.id}>
            {[
              s.provider,
              s.label,
              s.resolution,
              s.video,
              s.audio,
              s.container,
              s.hdr,
              s.bytes === undefined ? undefined : s.bytes + " bytes",
              s.audioLanguages?.join(", "),
              s.subtitles?.join(", "),
              s.compatibility,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ))
      )}
    </section>
  );
}

function Episodes({ item, progress }: { item: Title; progress?: Guest["progress"] }) {
  const [index, pick] = useState(0);
  const episode = item.episodes[index];
  return (
    <>
      {episode && (
        <section>
          <h2>Episodes</h2>
          <div className="season-picker actions" role="radiogroup" aria-label="Season">
            {Array.from(new Set(item.episodes.map((x) => x.season))).map((n) => (
              <button
                key={n}
                role="radio"
                aria-checked={episode.season === n}
                aria-pressed={episode.season === n}
                onClick={() => pick(item.episodes.findIndex((x) => x.season === n))}
              >
                Season {n}
              </button>
            ))}
          </div>
          <div className="actions episode-picker">
            {item.episodes.map(
              (x, i) =>
                x.season === episode.season && (
                  <button
                    key={x.id}
                    aria-pressed={i === index}
                    onClick={() => pick(i)}
                  >
                    {x.number}. {x.title}
                  </button>
                ),
            )}
            {index + 1 < item.episodes.length && (
              <button onClick={() => pick(index + 1)}>Next episode →</button>
            )}
          </div>
          {progress?.[episode.id] ? (
            <p className="episode-progress-note">
              {progress[episode.id].completed
                ? "Watched"
                : `${progress[episode.id].position} of ${progress[episode.id].duration} seconds watched`}
            </p>
          ) : null}
        </section>
      )}
      <Sources key={episode?.id ?? item.id} id={episode?.id ?? item.id} />
    </>
  );
}

function Shell({ items, rows, initial }: Catalogue & { initial: Guest }) {
  const [page, go] = useState<Page>("Home");
  const [expanded, expand] = useState(false);
  const [detail, select] = useState<Title>();
  const [slide, rotate] = useState(0);
  const [query, search] = useState("");
  const [matches, results] = useState(items);
  const [guest, update] = useState(initial);
  const [identity, setIdentity] = useState<Identity>({});
  const active = useRef<Identity>({});
  const [savedTitle, chooseSaved] = useState<string>();
  const [resume, chooseResume] = useState<{ id: string; name: string }>();
  const [resumeLocal, setResumeLocal] = useState<string>();
  const [live, setLive] = useState(false);
  const [playerActive, setPlayerActive] = useState(false);
  const [heroHeld, setHeroHeld] = useState(false);
  const [dismissedResume, setDismissedResume] = useState<string[]>(readDismissed);
  const [syncStatus, status] = useState("");
  const [, render] = useState(0);
  const reducedMotion = usePrefersReducedMotion();
  const { store } = identity;
  const prefs = store?.view ?? guest;
  function switchProfile(next: Identity) {
    if (active.current.store !== next.store) {
      active.current.store?.stop();
      chooseSaved(undefined);
      chooseResume(undefined);
      setResumeLocal(undefined);
      setLive(false);
      setPlayerActive(false);
    }
    active.current = next;
    setIdentity(next);
    status("");
  }
  async function sync(change?: Omit<Change, "base" | "key">, discard = false) {
    if (!store) return;
    try {
      await store.run(change, discard);
      if (active.current.store === store) status("");
    } catch (error) {
      if (active.current.store !== store) return;
      if (
        error instanceof AccountError &&
        [401, 403, 404].includes(error.status)
      ) {
        switchProfile({});
        status("Session or profile unavailable. Returned to guest mode.");
      } else
        status(
          error instanceof AccountError && error.status === 409
            ? "Conflicting update. Review the server version before retrying."
            : "Sync unavailable. Retry before making another change to this item.",
        );
    } finally {
      if (active.current.store === store) render((n) => n + 1);
    }
  }
  useEffect(() => {
    if (!store) return;
    const refresh = () => void sync();
    refresh();
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [store]);

  const [sources, check] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const featured = items.slice(0, 4);
  const heroItem = featured[slide % Math.max(featured.length, 1)] ?? items[0];
  const item = detail ?? heroItem;
  const saved = prefs.saved.includes(item.id);
  const shelves = Object.keys(rows) as Shelf[];
  const continueEntries = selectContinueWatching(
    guest.progress,
    store ? store.view.history : undefined,
    items,
  );
  const primaryResume = continueEntries[0];

  useEffect(() => {
    if (detail || live || page !== "Home" || heroHeld || reducedMotion || featured.length < 2)
      return;
    let timer: number | undefined;
    const arm = () => {
      if (document.hidden) return;
      timer = window.setTimeout(() => {
        rotate((index) => nextIndex(index, featured.length));
        arm();
      }, 8000);
    };
    const onVisibility = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (!document.hidden) arm();
    };
    arm();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [detail, live, page, heroHeld, reducedMotion, featured.length]);

  useEffect(() => {
    if (detail || live || page !== "Home" || featured.length < 2 || document.hidden) return;
    const next = featured[nextIndex(slide, featured.length)];
    if (!next?.backdrop) return;
    const image = new Image();
    image.decoding = "async";
    image.src = next.backdrop;
    return () => {
      image.src = "";
    };
  }, [detail, live, page, slide, featured]);

  function toggle(key: "saved" | "hidden", value: string) {
    const values = prefs[key];
    const next = {
      ...prefs,
      [key]: values.includes(value)
        ? values.filter((v) => v !== value)
        : [...values, value],
      error: false,
    };
    if (store) {
      void sync(
        key === "saved"
          ? { kind: "watchlist", item: value, delete: values.includes(value) }
          : {
              kind: "preferences",
              item: "home",
              preferences: { ...store.view.prefs, hidden: next.hidden },
            },
      );
      return;
    }
    const guestNext = { ...guest, ...next, progress: guest.progress, error: false };
    update(guestNext);
    void persistGuest(guestNext).catch(() => update((v) => ({ ...v, error: true })));
  }

  function open(title?: Title, showSources = false) {
    select(title);
    check(showSources);
    setHeroHeld(false);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }
  function navigate(next: Page) {
    chooseSaved(undefined);
    chooseResume(undefined);
    setResumeLocal(undefined);
    if (next === "Home") rotate(0);
    go(next);
    expand(false);
    open();
  }
  function openLocalResume(id: string) {
    chooseSaved(undefined);
    chooseResume(undefined);
    setResumeLocal(id);
    go("Library");
    expand(false);
    open();
  }
  function resumeEntry(entry: ContinueWatchingEntry) {
    if (entry.local) {
      openLocalResume(entry.id);
      return;
    }
    if (store) {
      chooseSaved(undefined);
      go("Discover");
      expand(false);
      open();
      chooseResume({ id: entry.id, name: entry.name });
      setLive(true);
      return;
    }
    openLocalResume(entry.id);
  }
  function removeEntry(entry: ContinueWatchingEntry) {
    if (store) {
      void sync({ kind: "progress", item: entry.id, delete: true });
      return;
    }
    const progress = { ...guest.progress };
    delete progress[entry.id];
    const next = { ...guest, progress };
    update(next);
    void persistGuest(next).catch(() => update((v) => ({ ...v, error: true })));
    if (entry.local && isTauri())
      void invoke("local_media_set_watched", { id: entry.id, watched: false }).catch(() => {});
  }
  function markEntryWatched(entry: ContinueWatchingEntry) {
    if (store) {
      void sync({
        kind: "progress",
        item: entry.id,
        position: entry.duration,
        duration: entry.duration,
        completed: true,
      });
      return;
    }
    const nextProgress = {
      ...guest.progress,
      [entry.id]: {
        name: entry.name,
        position: entry.duration,
        duration: entry.duration,
        completed: true,
      },
    };
    const next = { ...guest, progress: nextProgress };
    update(next);
    void persistGuest(next).catch(() => update((v) => ({ ...v, error: true })));
    if (entry.local && isTauri())
      void invoke("local_media_set_watched", { id: entry.id, watched: true }).catch(() => {});
  }
  function dismissResume(id: string) {
    setDismissedResume((current) => {
      const next = [...current.filter((value) => value !== id), id].slice(-32);
      try {
        sessionStorage.setItem(resumeDismissKey, JSON.stringify(next));
      } catch {
        /* session storage may be unavailable */
      }
      return next;
    });
  }

  useEffect(() => {
    let alive = true;
    demo.search(query, "en").then((list) => {
      if (alive) results(list);
    });
    return () => {
      alive = false;
    };
  }, [query]);
  useEffect(() => {
    if (sources) document.getElementById("sources")?.scrollIntoView();
  }, [sources, detail]);
  const filtered =
    page === "Search"
      ? matches
      : items.filter(
          (x) =>
            page === "Discover" ||
            (page === "Movies" && x.kind === "movie") ||
            (page === "Series" && x.kind === "series") ||
            (page === "Watchlist" && prefs.saved.includes(x.id)),
        );
  return (
    <>
      <aside className={expanded ? "expanded" : ""}>
        <button
          className="brand"
          aria-label="Toggle navigation"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <Brand />
        </button>
        <nav>
          {pages.map((name) => (
            <button
              key={name}
              type="button"
              title={name}
              aria-label={name}
              aria-current={page === name ? "page" : undefined}
              onClick={() => navigate(name)}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                stroke="currentColor"
                fill="none"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={icons[name]} />
              </svg>
              <span>{name}</span>
            </button>
          ))}
        </nav>
      </aside>
      <main>
        <Suspense fallback={<p role="status">Loading…</p>}>
          {syncStatus && (
            <section role="alert">
              <p>{syncStatus}</p>
              {store && (
                <div className="actions">
                  <button onClick={() => void sync()}>Retry sync</button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Discard all unsent profile changes and reload server data?",
                        )
                      )
                        void sync(undefined, true);
                    }}
                  >
                    Use server data
                  </button>
                </div>
              )}
            </section>
          )}

          {prefs.error && (
            <p role="alert">
              Device storage unavailable. Changes may only last this session.
            </p>
          )}
          {live &&
          store &&
          identity.session &&
          !detail &&
          (page === "Home" || page === "Discover") ? (
            <Suspense fallback={<p role="status">Loading discovery…</p>}>
              <Discovery
                key={store.profile + page}
                initialTitle={resume ? undefined : savedTitle}
                api={identity.session.api}
                profile={store.profile}
                hidden={prefs.hidden}
                saved={prefs.saved}
                history={store.view.history}
                checkpoint={(item, progress) =>
                  void sync({ kind: "progress", item, ...progress })
                }
                resume={resume}
                toggle={toggle}
                onPlayerActive={setPlayerActive}
                language={store ? store.view.prefs.language : "en"}
                demo={() => {
                  chooseSaved(undefined);
                  chooseResume(undefined);
                  setLive(false);
                }}
                addons={() => navigate("Add-ons")}
              />
            </Suspense>
          ) : detail ? (
            <>
              <article className={"hero detail-hero" + (detail.id === "demo-0" ? " wide" : "")}>
                <img key={detail.id} className="scene" src={detail.backdrop} alt="" />
                <div className="hero-shade" aria-hidden="true" />
                <div className="hero-copy">
                  <button className="back" onClick={() => open()}>
                    ← Back to {page}
                  </button>
                  <small>Movirune · Fictional demo</small>
                  <TitleArt title={detail.title} headingRef={heading} className="hero-title" />
                  <MetaBadges
                    items={[
                      { label: detail.kind === "series" ? "Series" : "Film", tone: "type" as const },
                      String(detail.year),
                      detail.classification,
                      ...detail.genres,
                      {
                        key: "rating",
                        label:
                          detail.year > 2026
                            ? "Unrated"
                            : `★ ${detail.rating.toFixed(1)} · Movirune demo`,
                        tone: "rating" as const,
                      },
                      {
                        label:
                          detail.kind === "series"
                            ? `${detail.episodes.length || 1} episodes · ${detail.minutes} min`
                            : `${detail.minutes} min`,
                        tone: "muted" as const,
                      },
                    ]}
                  />
                  <div className="genres">{detail.genres.join("  /  ")}</div>
                  <Synopsis text={detail.overview} />
                  {detail.director && (
                    <p className="credits-line">
                      Director · {detail.director}
                      <br />
                      Cast · {detail.cast?.join(", ")}
                    </p>
                  )}
                  <div className="actions hero-actions">
                    <button
                      className="primary"
                      onClick={() => {
                        document.getElementById("sources")?.scrollIntoView();
                      }}
                    >
                      View sources
                    </button>
                    <button
                      aria-pressed={saved}
                      className="secondary"
                      onClick={() => toggle("saved", detail.id)}
                    >
                      {saved ? "✓ Saved" : "+ Watchlist"}
                    </button>
                  </div>
                </div>
              </article>
              <div id="sources">
                <Episodes key={detail.id} item={detail} progress={store ? undefined : guest.progress} />
              </div>
              <MediaRail
                label="More to explore"
                items={items.filter((x) => x.id !== detail.id)}
                open={open}
              />
            </>
          ) : page === "Home" ? (
            <>
              <Hero
                item={heroItem}
                slide={slide}
                featured={featured}
                saved={prefs.saved.includes(heroItem.id)}
                headingRef={heading}
                onSlide={rotate}
                onDetails={(title) => open(title)}
                onSources={(title) => open(title, true)}
                onToggleSaved={(id) => toggle("saved", id)}
                onHold={setHeroHeld}
                onInteract={() => setHeroHeld(true)}
              />
              <ContinueWatchingShelf
                entries={continueEntries}
                onResume={resumeEntry}
                onRemove={removeEntry}
                onMarkWatched={markEntryWatched}
              />
              {shelves
                .filter((key) => !prefs.hidden.includes(key))
                .map((key) => (
                  <MediaRail
                    key={key}
                    label={key}
                    items={rows[key]
                      .map((id) => items.find((x) => x.id === id))
                      .filter((title): title is Title => Boolean(title))}
                    open={open}
                  />
                ))}
              {shelves.every((key) => prefs.hidden.includes(key)) && (
                <button onClick={() => navigate("Settings")}>
                  Choose home rows
                </button>
              )}
              {primaryResume &&
              !dismissedResume.includes(primaryResume.id) &&
              !playerActive ? (
                <FloatingResumeCard
                  entry={primaryResume}
                  onResume={(entry) => {
                    dismissResume(entry.id);
                    resumeEntry(entry);
                  }}
                  onDismiss={dismissResume}
                />
              ) : null}
            </>
          ) : (
            <section className="page">
              <small>
                {[
                  "Add-ons",
                  "Library",
                  "Profiles",
                  "Settings",
                  "Diagnostics",
                  "Continue Watching",
                ].includes(page)
                  ? "Movirune"
                  : "Movirune · Fictional demo"}
              </small>
              <h1 tabIndex={-1} ref={heading}>
                {page}
              </h1>
              {page === "Discover" && store && (
                <button onClick={() => setLive(true)}>Live discovery</button>
              )}
              {page === "Watchlist" &&
                prefs.saved.some((id) =>
                  /^tmdb:(tv|movie):[0-9]+$/.test(id),
                ) && (
                  <section>
                    <h2>Live watchlist</h2>
                    {prefs.saved
                      .filter((id) => /^tmdb:(tv|movie):[0-9]+$/.test(id))
                      .map((id) => (
                        <p key={id}>
                          <button
                            onClick={() => {
                              navigate("Discover");
                              chooseSaved(id);
                              setLive(true);
                            }}
                          >
                            View {id}
                          </button>{" "}
                          <button onClick={() => toggle("saved", id)}>
                            Remove
                          </button>
                        </p>
                      ))}
                  </section>
                )}
              {page === "Library" ? (
                <Library
                  autoResumeId={resumeLocal}
                  onResumeHandled={() => setResumeLocal(undefined)}
                  onPlayerActive={setPlayerActive}
                  onProgress={(id, progress) => {
                    if (store) {
                      if (progress)
                        void sync({
                          kind: "progress",
                          item: id,
                          position: progress.position,
                          duration: progress.duration,
                          completed: progress.completed,
                        });
                      else void sync({ kind: "progress", item: id, delete: true });
                      return;
                    }
                    const next = { ...guest, progress: { ...guest.progress } };
                    if (!progress) delete next.progress[id];
                    else next.progress[id] = progress;
                    update(next);
                    void persistGuest(next).catch(() =>
                      update((v) => ({ ...v, error: true })),
                    );
                  }}
                />
              ) : page === "Add-ons" ? (
                identity.session && store ? (
                  <Addons
                    key={store.profile}
                    name={identity.name}
                    api={identity.session.api}
                    id={store.profile}
                  />
                ) : (
                  <>
                    <p>
                      Choose a viewing profile to manage optional metadata
                      providers. Guest discovery stays offline.
                    </p>
                    <button onClick={() => navigate("Profiles")}>
                      Choose profile
                    </button>
                  </>
                )
              ) : page === "Profiles" ? (
                <Account identity={identity} select={switchProfile} />
              ) : page === "Diagnostics" ? (
                <Diagnostics />
              ) : page === "Settings" ? (
                <>
                  <h2>Home rows</h2>
                  {shelves.map((key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={!prefs.hidden.includes(key)}
                        onChange={() => toggle("hidden", key)}
                      />{" "}
                      {key}
                    </label>
                  ))}
                  {store ? (
                    <>
                      <h2>Preferences · {identity.name}</h2>
                      <form
                        key={store.profile + JSON.stringify(store.view.prefs)}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const d = new FormData(e.currentTarget);
                          void sync({
                            kind: "preferences",
                            item: "home",
                            preferences: {
                              language: String(d.get("language")),
                              audio: String(d.get("audio")),
                              subtitles: String(d.get("subtitles")),
                              autoplay: d.has("autoplay"),
                              hidden: prefs.hidden,
                            },
                          });
                        }}
                      >
                        {(["language", "audio", "subtitles"] as const).map(
                          (key) => (
                            <label key={key}>
                              {key}
                              <input
                                required
                                name={key}
                                pattern={"[A-Za-z0-9._:\\-]+"}
                                defaultValue={store.view.prefs[key]}
                              />
                            </label>
                          ),
                        )}
                        <label>
                          <input
                            type="checkbox"
                            name="autoplay"
                            defaultChecked={store.view.prefs.autoplay}
                          />
                          Autoplay preference
                        </label>
                        <button>Save preferences</button>
                      </form>
                      <p>Playback preferences are stored for future players.</p>
                      <button onClick={() => void sync()}>Sync now</button>
                      <button
                        onClick={async () => {
                          if (
                            confirm(
                              "Copy only your guest watchlist to this profile?",
                            )
                          )
                            for (const id of guest.saved)
                              if (!store.view.saved.includes(id))
                                await sync({ kind: "watchlist", item: id });
                        }}
                      >
                        Import guest watchlist
                      </button>
                    </>
                  ) : (
                    <p>
                      Guest watchlist and row choices stay on this device. No
                      analytics or account sync.
                    </p>
                  )}
                  <button onClick={() => navigate("Diagnostics")}>
                    Device diagnostics
                  </button>
                </>
              ) : page === "Continue Watching" && !store ? (
                <>
                  {Object.keys(guest.progress).length === 0 ? (
                    <p>No local playback progress on this device.</p>
                  ) : (
                    Object.entries(guest.progress).map(([id, progress]) => (
                      <article key={id}>
                        <h2>{progress.name}</h2>
                        <p>
                          {progress.completed
                            ? "Completed"
                            : progress.position + " of " + progress.duration + " seconds"}
                        </p>
                        <div className="actions">
                          <button onClick={() => navigate("Library")}>Open in Library</button>
                          {!progress.completed ? (
                            <button
                              onClick={() =>
                                markEntryWatched({
                                  id,
                                  ...progress,
                                  local: id.startsWith("local:"),
                                })
                              }
                            >
                              Mark watched
                            </button>
                          ) : null}
                          <button
                            onClick={() =>
                              removeEntry({
                                id,
                                ...progress,
                                local: id.startsWith("local:"),
                              })
                            }
                          >
                            Remove from Continue Watching
                          </button>
                        </div>
                      </article>
                    ))
                  )}
                </>
              ) : page === "Continue Watching" && store ? (
                <>
                  <button onClick={() => void sync()}>Sync now</button>
                  {store.view.history.size === 0 && (
                    <p>No progress in this profile.</p>
                  )}
                  {Array.from(store.view.history, ([entryId, progress]) => (
                    <article key={entryId}>
                      <h2>{items.find((x) => x.id === entryId)?.title ?? entryId}</h2>
                      <p>
                        {progress.completed
                          ? "Completed"
                          : progress.position +
                            " of " +
                            progress.duration +
                            " seconds"}
                      </p>
                      {/^(tmdb:movie:|tmdb:tv:)[0-9]+$/.test(entryId) && (
                        <button
                          onClick={() => {
                            chooseSaved(undefined);
                            go("Discover");
                            expand(false);
                            open();
                            chooseResume({
                              id: entryId,
                              name: items.find((x) => x.id === entryId)?.title ?? entryId,
                            });
                            setLive(true);
                          }}
                        >
                          Resume
                        </button>
                      )}
                      {!progress.completed ? (
                        <button
                          onClick={() =>
                            void sync({
                              kind: "progress",
                              item: entryId,
                              position: progress.duration,
                              duration: progress.duration,
                              completed: true,
                            })
                          }
                        >
                          Mark as watched
                        </button>
                      ) : null}
                      <button
                        onClick={() => {
                          if (
                            confirm("Remove this entry from viewing history?")
                          )
                            void sync({ kind: "progress", item: entryId, delete: true });
                        }}
                      >
                        Remove from history
                      </button>
                    </article>
                  ))}
                </>
              ) : page in empty ? (
                <p>{empty[page as keyof typeof empty]}</p>
              ) : (
                <>
                  {page === "Search" && (
                    <input
                      type="search"
                      aria-label="Search demo"
                      placeholder="Title, genre or language"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  )}
                  {filtered.length ? (
                    <MediaRail
                      label={
                        filtered.length === 1
                          ? "1 title"
                          : filtered.length + " titles"
                      }
                      items={filtered}
                      open={open}
                    />
                  ) : (
                    <p>
                      {page === "Watchlist"
                        ? prefs.saved.length
                          ? "No saved demo titles."
                          : "Save a title from Home to see it here."
                        : "No matching titles."}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </Suspense>
      </main>
    </>
  );
}
function App() {
  const [data, set] = useState<Catalogue & { initial: Guest }>();
  const [failed, fail] = useState(false);
  function load() {
    fail(false);
    Promise.all([demo.catalogue("en"), loadGuest()])
      .then(([titles, initial]) => set({ ...titles, initial }))
      .catch(() => fail(true));
  }
  useEffect(load, []);
  return failed ? (
    <button onClick={load}>Catalogue unavailable · Retry</button>
  ) : data?.items.length ? (
    <Shell {...data} />
  ) : (
    <div className="loading" role="status">
      {data ? "No titles available" : "Loading catalogue…"}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
