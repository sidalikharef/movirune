import React, { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Brand } from "@movirune/ui";
import { action } from "@movirune/tv-navigation";
import { Diagnostics } from "./diagnostics";
import {
  TVAccounts,
  TVError,
  artwork,
  approvedVideo,
  type Profile,
  type MediaRecord,
  type ResolvedSource,
  type Entry,
  type Progress,
  type Change,
  type Preferences,
  type Browse,
} from "./api";
import {
  entryKey,
  mediaIdentity,
  watchIdentity,
  progressValue,
  mutationKey,
  pullLibrary,
  nextChange,
} from "./library";
import "./style.css";

type Category = "movie" | "tv" | "anime";

type Page =
  | "login"
  | "profiles"
  | "pin"
  | "home"
  | "search"
  | "library"
  | "detail"
  | "watch"
  | "player"
  | "diagnostics";
const apiOrigin =
  import.meta.env.VITE_VIDAA_API_ORIGIN ||
  "https://movirune-server.sidalikharef.cc";
const mediaOrigin = import.meta.env.VITE_VIDAA_MEDIA_ORIGIN || "";
const api = new TVAccounts(apiOrigin);
const base = { page: 1, language: "en" };
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed.";
function useRemote(
  page: Page,
  back: () => void,
  remembered: React.MutableRefObject<string>,
) {
  const backRef = useRef(back);
  backRef.current = back;
  useLayoutEffect(() => {
    if (page === "diagnostics") return;
    function controls() {
      return Array.from(
        document.querySelectorAll<HTMLElement>("[data-tv]:not([disabled])"),
      ).filter((el) => el.getClientRects().length > 0);
    }
    const active =
      controls().find((el) => el.dataset.tv === remembered.current) ||
      controls()[0];
    active?.focus();
    function handle(event: KeyboardEvent) {
      const target = document.activeElement as HTMLElement;
      const input = target?.tagName === "INPUT";
      const key = action(event.key, event.keyCode);
      // Do not swallow Backspace while editing; Escape/TV Back returns.
      if (
        input &&
        (event.key === "Backspace" ||
          key === "ArrowLeft" ||
          key === "ArrowRight")
      )
        return;
      if (key === "Back") {
        event.preventDefault();
        if (!event.repeat) backRef.current();
        return;
      }
      if (key === "Enter" && event.repeat && !input) {
        event.preventDefault();
        return;
      }
      if (!key.startsWith("Arrow")) return;
      event.preventDefault();
      const list = controls();
      if (
        (page === "login" || page === "pin" || page === "search") &&
        (key === "ArrowDown" || key === "ArrowUp") &&
        (target?.tagName === "INPUT" || target?.closest("form"))
      ) {
        const row = Array.from(
          target
            .closest("form")
            ?.querySelectorAll<HTMLElement>("[data-tv]:not([disabled])") || [],
        );
        const index = row.indexOf(target);
        if (index >= 0) {
          const next = row[index + (key === "ArrowDown" ? 1 : -1)];
          if (next) {
            next.focus();
            return;
          }
        }
      }
      const origin = target?.getBoundingClientRect();
      if (!origin || !list.includes(target)) {
        list[0]?.focus();
        return;
      }
      const cx = origin.left + origin.width / 2,
        cy = origin.top + origin.height / 2;
      let best: HTMLElement | undefined,
        score = Infinity;
      for (const el of list) {
        if (el === target) continue;
        const r = el.getBoundingClientRect(),
          dx = r.left + r.width / 2 - cx,
          dy = r.top + r.height / 2 - cy;
        const forward =
          key === "ArrowRight"
            ? dx
            : key === "ArrowLeft"
              ? -dx
              : key === "ArrowDown"
                ? dy
                : -dy;
        const across =
          key === "ArrowRight" || key === "ArrowLeft"
            ? Math.abs(dy)
            : Math.abs(dx);
        if (forward <= 4) continue;
        const candidate = forward + across * 5;
        if (candidate < score) {
          best = el;
          score = candidate;
        }
      }
      best?.focus();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [page, remembered]);
}
function App() {
  const [page, setPage] = useState<Page>("login");
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profile, setProfile] = useState<Profile>();
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [pin, setPin] = useState("");
  const [query, setQuery] = useState(""),
    [kind, setKind] = useState<Category>("movie");
  const [items, setItems] = useState<MediaRecord[]>([]),
    [detail, setDetail] = useState<MediaRecord>(),
    [episode, setEpisode] = useState<number>();
  const [sources, setSources] = useState<ResolvedSource[]>([]),
    [videoUrl, setVideoUrl] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState<"home" | "search" | "library">(
    "home",
  );
  const [records, setRecords] = useState<Map<string, Entry>>(new Map());
  const [libraryTitles, setLibraryTitles] = useState<MediaRecord[]>([]);
  const [libraryTab, setLibraryTab] = useState<
    "favorite" | "watchlist" | "progress"
  >("favorite");
  const [libraryReady, setLibraryReady] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [prefs, setPrefs] = useState<Preferences>();
  const [volume, setVolume] = useState(1);
  const [position, setPosition] = useState(0),
    [duration, setDuration] = useState(0);
  const [resumePoint, setResumePoint] = useState(0);
  const entriesRef = useRef(new Map<string, Entry>());
  const profileGeneration = useRef(0),
    writePending = useRef(false),
    loadedLibrary = useRef(false),
    lastSaved = useRef(0);
  const episodeTarget = useRef<{
    Season: number;
    Number: number;
    ID: number;
  }>();
  const profileRef = useRef<Profile>();
  const request = useRef(0),
    remembered = useRef(""),
    catalogFocus = useRef(""),
    player = useRef<HTMLVideoElement>(null);
  function go(next: Page, focus = "") {
    remembered.current = focus;
    setPage(next);
    setError("");
  }
  function clearProfile() {
    profileGeneration.current++;
    profileRef.current = undefined;
    loadedLibrary.current = false;
    writePending.current = false;
    entriesRef.current = new Map();
    setRecords(new Map());
    setLibraryTitles([]);
    setLibraryReady(false);
    setMutating(false);
    setPrefs(undefined);
    episodeTarget.current = undefined;
    setProfile(undefined);
    setItems([]);
    setDetail(undefined);
    setSources([]);
    setVideoUrl("");
    setEpisode(undefined);
  }
  function back() {
    request.current++;
    setBusy(false);
    if (page === "player") {
      saveProgress(false);
      player.current?.pause();
      setVideoUrl("");
      go("watch");
    } else if (page === "watch")
      go(
        "detail",
        episodeTarget.current ? "episode-" + episodeTarget.current.ID : "watch",
      );
    else if (page === "detail") go(previous, catalogFocus.current);
    else if (page === "search" || page === "library") {
      go("home", page === "library" ? "library" : "search");
      loadCatalog(kind);
    } else if (page === "home") {
      clearProfile();
      go("profiles");
    } else if (page === "pin") {
      clearProfile();
      setPin("");
      go("profiles");
    } else if (page === "profiles") {
      void api.logout().catch(() => {});
      clearProfile();
      setProfiles([]);
      go("login");
    }
  }
  useRemote(page, back, remembered);
  async function run<T>(
    job: () => Promise<T>,
    success: (value: T) => void,
    failed?: () => void,
  ) {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const value = await job();
      if (id === request.current) success(value);
    } catch (e) {
      if (id === request.current) {
        if (
          e instanceof TVError &&
          e.status === 401 &&
          page !== "login" &&
          page !== "pin"
        ) {
          api.clear();
          clearProfile();
          go("login");
        }
        setError(message(e));
        failed?.();
      }
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  function signIn(event: React.FormEvent) {
    event.preventDefault();
    const secret = password;
    setPassword("");
    void run(
      async () => {
        await api.signIn(email.trim(), secret);
        return api.profiles();
      },
      (result) => {
        setProfiles(result || []);
        setEmail("");
        go("profiles");
      },
      () => api.clear(),
    );
  }
  function choose(p: Profile) {
    if (p.locked) {
      setProfile(p);
      setPin("");
      go("pin");
    } else enter(p);
  }
  function enter(p: Profile) {
    clearProfile();
    profileRef.current = p;
    setProfile(p);
    setVolume(1);
    setLibraryTab("favorite");
    void refreshLibrary(p);
    setItems([]);
    setKind("movie");
    go("home", "movies");
    void run(
      () => api.discovery(p.id, { ...base, kind: "movie", feed: "trending" }),
      (r) => setItems(r.Items || []),
    );
  }
  function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
    const p = profile,
      secret = pin;
    setPin("");
    void run(
      () => api.unlock(p.id, secret),
      () => enter(p),
    );
  }
  function browseRequest(k: Category, search = false): Browse {
    if (search)
      return {
        ...base,
        kind: k === "movie" ? "movie" : "tv",
        feed: "search",
        query: query.trim(),
      };
    if (k === "anime")
      return {
        ...base,
        kind: "tv",
        feed: "filter",
        genre: 16,
        originalLanguage: "ja",
        sort: "popularity.desc",
      };
    return { ...base, kind: k, feed: "trending" };
  }
  function loadCatalog(k: Category, search = false) {
    if (!profile) return;
    setKind(k);
    setItems([]);
    void run(
      () => api.discovery(profile.id, browseRequest(k, search)),
      (r) =>
        setItems(
          k === "anime" && search
            ? (r.Items || []).filter((m) => m.Anime)
            : r.Items || [],
        ),
    );
  }
  function open(m: MediaRecord) {
    if (!profile) return;
    const match = /^tmdb:(movie|tv):(\d+)$/.exec(m.id);
    if (!match) return;
    catalogFocus.current =
      (document.activeElement as HTMLElement)?.dataset.tv || m.id;
    setPrevious(page === "search" || page === "library" ? page : "home");
    setDetail(m);
    setEpisode(undefined);
    episodeTarget.current = undefined;
    go("detail", "back");
    void run(
      () =>
        api.discovery(profile.id, {
          ...base,
          kind: match[1] as "movie" | "tv",
          feed: "details",
          id: Number(match[2]),
        }),
      (r) => {
        if (r.Items?.[0]) setDetail(r.Items[0]);
      },
    );
  }
  function season(n: number) {
    if (!profile || !detail) return;
    const m = detail;
    setEpisode(undefined);
    void run(
      () =>
        api.discovery(profile.id, {
          ...base,
          kind: "tv",
          feed: "details",
          id: Number(m.id.split(":")[2]),
          season: n,
        }),
      (r) => setDetail({ ...m, Episodes: r.Items?.[0]?.Episodes || [] }),
    );
  }
  function watch(ep?: number) {
    if (!profile || !detail || profile.system_kind === "kids") return;
    const series = detail.id.startsWith("tmdb:tv:");
    if (series && !ep) return;
    episodeTarget.current = ep
      ? detail.Episodes?.find((e) => e.ID === ep)
      : undefined;
    if (series && !episodeTarget.current) return;
    setEpisode(ep);
    setSources([]);
    go("watch", "back");
    if (!mediaOrigin) return;
    void run(
      () =>
        api.streams(
          profile.id,
          series ? "series" : "movie",
          (/^tt[0-9]+$/.test(detail.IMDB || "") ? detail.IMDB! : detail.id) +
            (episodeTarget.current
              ? ":" +
                episodeTarget.current.Season +
                ":" +
                episodeTarget.current.Number
              : ""),
        ),
      (list) => setSources(Array.isArray(list) ? list : []),
    );
  }
  function play(source: ResolvedSource) {
    const url = approvedVideo(source, mediaOrigin);
    if (!url) return;
    if (!detail) return;
    const stored = entriesRef.current.get(
      entryKey("progress", watchIdentity(detail.id, episodeTarget.current)),
    )?.value as Progress | undefined;
    setResumePoint(stored && !stored.completed ? stored.position : 0);
    lastSaved.current = 0;
    setPosition(0);
    setDuration(0);
    setVideoUrl(url);
    go("player", "toggle");
  }

  async function refreshLibrary(
    p: Profile,
  ): Promise<Map<string, Entry> | undefined> {
    const generation = profileGeneration.current;
    const active = () =>
      profileGeneration.current === generation &&
      profileRef.current?.id === p.id;
    try {
      const current = await pullLibrary(api, p.id, active);
      if (!active()) return;
      entriesRef.current = current;
      loadedLibrary.current = true;
      setRecords(current);
      setLibraryReady(true);
      const values = current.get(entryKey("preferences", "home"))?.value;
      if (values && typeof values === "object" && "autoplay" in values)
        setPrefs(values as Preferences);
      return current;
    } catch {
      if (active()) {
        loadedLibrary.current = false;
        setLibraryReady(false);
      }
    }
  }
  async function mutate(change: Omit<Change, "key" | "base">, silent = false) {
    const p = profileRef.current,
      generation = profileGeneration.current;
    if (!p || !loadedLibrary.current || writePending.current) return;
    writePending.current = true;
    setMutating(true);
    try {
      const payload = nextChange(entriesRef.current, change, mutationKey());
      const result = await api.push(p.id, [payload]);
      if (generation !== profileGeneration.current) return;
      if (!result?.revisions?.length) throw Error("Invalid revision.");
      const value = change.delete
        ? null
        : change.kind === "progress"
          ? {
              position: change.position || 0,
              duration: change.duration || 0,
              completed: !!change.completed,
              ...(change.series ? { series: change.series } : {}),
            }
          : true;
      const updated = new Map(entriesRef.current);
      updated.set(entryKey(change.kind, change.item), {
        kind: change.kind,
        item: change.item,
        revision: result.revisions[0],
        updated: new Date().toISOString(),
        value,
      });
      entriesRef.current = updated;
      setRecords(updated);
    } catch {
      if (generation !== profileGeneration.current) return;
      await refreshLibrary(p);
      if (!silent && generation === profileGeneration.current)
        setError(
          "Library changed or the network failed. Check your library and retry.",
        );
    } finally {
      if (generation === profileGeneration.current) {
        writePending.current = false;
        setMutating(false);
      }
    }
  }
  function saveProgress(ended: boolean) {
    const v = player.current;
    if (!v || !detail || !loadedLibrary.current) return;
    const value = progressValue(
      v.currentTime,
      v.duration,
      ended,
      episodeTarget.current ? detail.id : undefined,
    );
    if (!value || (!ended && value.position < 1) || writePending.current)
      return;
    if (!ended && value.position === lastSaved.current) return;
    lastSaved.current = value.position;
    void mutate(
      {
        kind: "progress",
        item: watchIdentity(detail.id, episodeTarget.current),
        ...value,
      },
      true,
    );
  }
  function openLibrary(tab: "favorite" | "watchlist" | "progress") {
    if (!profile || writePending.current) return;
    setLibraryTab(tab);
    setLibraryTitles([]);
    go("library", "library-" + tab);
    const p = profile,
      generation = profileGeneration.current;
    void run(async () => {
      const navigation = request.current;
      const current = await refreshLibrary(p);
      if (!current || generation !== profileGeneration.current)
        throw Error("Library unavailable. Try again.");
      const parents = Array.from(
        new Set(
          Array.from(current.values())
            .filter((e) => e.kind === tab && e.value !== null)
            .sort((a, b) => b.revision - a.revision)
            .map((e) => mediaIdentity(e.item)?.parent)
            .filter((x): x is string => !!x),
        ),
      ).slice(0, 12);
      const titles: MediaRecord[] = [];
      for (const parent of parents) {
        if (
          generation !== profileGeneration.current ||
          request.current !== navigation
        )
          break;
        const identity = mediaIdentity(parent);
        if (!identity) continue;
        try {
          const r = await api.discovery(p.id, {
            ...base,
            kind: identity.kind,
            feed: "details",
            id: identity.id,
          });
          if (r.Items?.[0]?.id === parent) titles.push(r.Items[0]);
        } catch {
          /* An unavailable or age-restricted title remains unshown. */
        }
      }
      return titles;
    }, setLibraryTitles);
  }
  function toggleSaved(kind: "favorite" | "watchlist") {
    if (!detail) return;
    void mutate({
      kind,
      item: detail.id,
      delete: records.get(entryKey(kind, detail.id))?.value === true,
    });
  }

  const tv = (id: string) => ({ "data-tv": id });
  const btn = (
    id: string,
    name: string,
    onClick: () => void,
    disabled = false,
  ) => (
    <button {...tv(id)} disabled={disabled} onClick={onClick}>
      {name}
    </button>
  );
  const background =
    page === "detail" && detail
      ? artwork(detail.Backdrop)
      : artwork(items[0]?.Backdrop);
  if (page === "diagnostics") return <Diagnostics onExit={() => go("login")} />;
  return (
    <main className="tv-shell">
      <header>
        <Brand />
        <span className="eyebrow">TV EDITION · PREVIEW</span>
      </header>
      <section className="content">
        {page === "login" && (
          <article className="auth">
            <span className="eyebrow">YOUR CINEMA. YOUR SCREEN.</span>
            <h1>Welcome to Movirune.</h1>
            <p>
              Sign in to access your personal profiles. Sessions stay in memory
              on this TV.
            </p>
            <form onSubmit={signIn}>
              <label>
                Email
                <input
                  {...tv("email")}
                  type="email"
                  autoComplete="off"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Password
                <input
                  {...tv("password")}
                  type="password"
                  autoComplete="off"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button {...tv("signin")} disabled={busy}>
                Sign in
              </button>
            </form>
            {btn(
              "diagnostics",
              "Playback diagnostics",
              () => go("diagnostics"),
              busy,
            )}
          </article>
        )}
        {page === "profiles" && (
          <>
            <h1>Who's watching?</h1>
            <p>Choose your profile.</p>
            <div className="profiles">
              {profiles.map((p) => (
                <button
                  {...tv("profile-" + p.id)}
                  key={p.id}
                  onClick={() => choose(p)}
                >
                  <span
                    className={
                      "avatar avatar-" +
                      ([
                        "orbit",
                        "ember",
                        "aurora",
                        "tide",
                        "meadow",
                        "violet",
                      ].includes(p.avatar)
                        ? p.avatar
                        : "orbit")
                    }
                  >
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                  {p.name}
                  {p.locked ? " · Locked" : ""}
                  {p.system_kind === "kids" ? " · Kids" : ""}
                </button>
              ))}
            </div>
            {profiles.length === 0 && (
              <p>No profiles yet. Create one from the desktop app.</p>
            )}
            {btn("logout", "Sign out", back, busy)}
          </>
        )}
        {page === "pin" && (
          <article className="auth">
            <h1>Unlock {profile?.name}</h1>
            <form onSubmit={unlock}>
              <label>
                Profile PIN
                <input
                  {...tv("pin")}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </label>
              <button {...tv("unlock")} disabled={busy}>
                Unlock
              </button>
            </form>
            {btn("back", "Back", back)}
          </article>
        )}
        {(page === "home" || page === "search") && (
          <>
            <nav>
              {btn(
                "movies",
                "Movies",
                () => loadCatalog("movie", page === "search"),
                busy,
              )}
              {btn(
                "series",
                "Series",
                () => loadCatalog("tv", page === "search"),
                busy,
              )}
              {btn(
                "anime",
                "Anime",
                () => loadCatalog("anime", page === "search"),
                busy,
              )}
              {btn(
                "library",
                "My library",
                () => openLibrary("favorite"),
                busy || mutating,
              )}
              {btn("search", page === "search" ? "Home" : "Search", () => {
                if (page === "search") {
                  go("home", "search");
                  loadCatalog(kind);
                } else {
                  setQuery("");
                  setItems([]);
                  go("search", "query");
                }
              })}
              {btn("profiles", "Switch profile", () => {
                request.current++;
                setBusy(false);
                clearProfile();
                go("profiles");
              })}
            </nav>
            {page === "home" ? (
              <div
                className="hero"
                style={
                  background
                    ? {
                        backgroundImage:
                          "linear-gradient(90deg,#10121c,transparent),url(" +
                          background +
                          ")",
                      }
                    : {}
                }
              >
                <span className="eyebrow">
                  TRENDING ·{" "}
                  {kind === "movie"
                    ? "MOVIES"
                    : kind === "anime"
                      ? "ANIME"
                      : "SERIES"}
                </span>
                <h1>{items[0]?.Name || "Discover your next favorite."}</h1>
                <p>{items[0]?.Overview?.slice(0, 240)}</p>
                {items[0] &&
                  btn("hero", "View details", () => open(items[0]), busy)}
              </div>
            ) : (
              <form
                className="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  loadCatalog(kind, true);
                }}
              >
                <label>
                  Search titles
                  <input
                    {...tv("query")}
                    required
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <button
                  {...tv("submit-search")}
                  disabled={busy || !query.trim()}
                >
                  Search
                </button>
              </form>
            )}
            <h2>
              {page === "search"
                ? "Search results"
                : kind === "movie"
                  ? "Trending movies"
                  : kind === "anime"
                    ? "Trending anime"
                    : "Trending series"}
            </h2>
            <div className="cards">
              {items.slice(0, 40).map((m) => (
                <button
                  {...tv(m.id)}
                  className="card"
                  key={m.id}
                  onClick={() => open(m)}
                >
                  <div className="poster">
                    {artwork(m.Poster) && (
                      <img src={artwork(m.Poster)} alt="" />
                    )}
                  </div>
                  <span>{m.Name}</span>
                  <small>{m.Date?.slice(0, 4) || "Title"}</small>
                </button>
              ))}
            </div>
            {!busy && !items.length && <p>No titles available.</p>}
          </>
        )}
        {page === "library" && (
          <>
            <span className="eyebrow">YOUR COLLECTION</span>
            <h1>My library</h1>
            <nav>
              {btn("home", "Home", back)}
              {btn(
                "library-favorite",
                "Favorites",
                () => openLibrary("favorite"),
                busy,
              )}
              {btn(
                "library-watchlist",
                "Watchlist",
                () => openLibrary("watchlist"),
                busy,
              )}
              {btn(
                "library-progress",
                "Watch history",
                () => openLibrary("progress"),
                busy,
              )}
            </nav>
            <p>
              Synced to your selected profile. Up to 12 recent supported titles
              are shown.
            </p>
            <div className="cards">
              {libraryTitles.map((m) => (
                <button
                  className="card"
                  key={m.id}
                  {...tv(m.id)}
                  onClick={() => open(m)}
                >
                  <div className="poster">
                    {artwork(m.Poster) && (
                      <img src={artwork(m.Poster)} alt="" />
                    )}
                  </div>
                  <span>{m.Name}</span>
                  <small>
                    {libraryTab === "progress"
                      ? "Watch history"
                      : m.Date?.slice(0, 4)}
                  </small>
                </button>
              ))}
            </div>
            {!busy && !libraryTitles.length && (
              <p>
                {libraryReady
                  ? "No supported titles in this section."
                  : "Library unavailable. Choose a tab to retry."}
              </p>
            )}
          </>
        )}
        {page === "detail" && detail && (
          <>
            <div
              className="hero detail"
              style={
                background
                  ? {
                      backgroundImage:
                        "linear-gradient(90deg,#10121c,transparent),url(" +
                        background +
                        ")",
                    }
                  : {}
              }
            >
              {btn("back", "Back", back)}
              <span className="eyebrow">
                {detail.Date?.slice(0, 4)} · {detail.Genres?.join(" · ")}
              </span>
              <h1>{detail.Name}</h1>
              <p>{detail.Overview}</p>
              {detail.Rating != null && (
                <p>Rating {detail.Rating.toFixed(1)}</p>
              )}
              <div className="detail-actions">
                {btn(
                  "favorite",
                  records.get(entryKey("favorite", detail.id))?.value === true
                    ? "Remove favorite"
                    : "Add favorite",
                  () => toggleSaved("favorite"),
                  !libraryReady || mutating,
                )}
                {btn(
                  "watchlist",
                  records.get(entryKey("watchlist", detail.id))?.value === true
                    ? "Remove from watchlist"
                    : "Add to watchlist",
                  () => toggleSaved("watchlist"),
                  !libraryReady || mutating,
                )}
              </div>
              {!detail.id.startsWith("tmdb:tv:") &&
                profile?.system_kind !== "kids" &&
                btn("watch", "Watch options", () => watch(), busy)}
            </div>
            {detail.Seasons?.length ? (
              <>
                <h2>Seasons</h2>
                <nav>
                  {detail.Seasons.filter((s) => s.Season > 0).map((s) => (
                    <button
                      key={s.Season}
                      {...tv("season-" + s.Season)}
                      disabled={busy}
                      onClick={() => season(s.Season)}
                    >
                      Season {s.Season}
                    </button>
                  ))}
                </nav>
              </>
            ) : null}
            {detail.Episodes?.length ? (
              <>
                <h2>Episodes</h2>
                <div className="cards">
                  {detail.Episodes.map((e) => (
                    <button
                      key={e.ID}
                      {...tv("episode-" + e.ID)}
                      disabled={busy || profile?.system_kind === "kids"}
                      onClick={() => watch(e.ID)}
                    >
                      S{e.Season} E{e.Number} · {e.Name}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {profile?.system_kind === "kids" && (
              <p>
                Playback from community sources is not available for Kids
                profiles.
              </p>
            )}
          </>
        )}
        {page === "watch" && (
          <>
            <h1>
              Watch {detail?.Name}
              {episode ? " · episode" : ""}
            </h1>
            {btn("back", "Back", back)}
            <p>
              Only operator-approved direct HTTPS MP4 files are supported in
              this preview. P2P, DRM, manifest and other transports are not
              supported.
            </p>
            {!mediaOrigin && (
              <p>
                No authorized media origin has been configured. Use a desktop
                client or playback diagnostics.
              </p>
            )}
            {mediaOrigin &&
              !busy &&
              sources.filter((s) => approvedVideo(s, mediaOrigin)).length ===
                0 && <p>No compatible authorized sources returned.</p>}
            <div className="source-list">
              {sources
                .filter((s) => approvedVideo(s, mediaOrigin))
                .sort((a, b) =>
                  prefs?.sourceSort === "name"
                    ? a.name.localeCompare(b.name)
                    : prefs?.sourceSort === "provider"
                      ? a.provider.localeCompare(b.provider)
                      : 0,
                )
                .map((s, i) => (
                  <button
                    {...tv("source-" + i)}
                    key={i}
                    onClick={() => play(s)}
                  >
                    {s.name} · {s.provider}
                  </button>
                ))}
            </div>
          </>
        )}
        {page === "player" && (
          <>
            <h1>{detail?.Name}</h1>
            <video
              ref={player}
              src={videoUrl}
              playsInline
              preload="metadata"
              onLoadedMetadata={() => {
                const v = player.current;
                if (!v) return;
                v.volume = volume;
                setDuration(v.duration);
                if (resumePoint > 0 && resumePoint < v.duration - 1)
                  v.currentTime = resumePoint;
                if (prefs?.autoplay) {
                  const promise = v.play();
                  if (promise) promise.catch(() => {});
                }
              }}
              onTimeUpdate={() => {
                const v = player.current;
                if (!v) return;
                setPosition(v.currentTime);
                if (v.currentTime - lastSaved.current >= 30)
                  saveProgress(false);
              }}
              onPause={() => saveProgress(false)}
              onEnded={() => saveProgress(true)}
              onError={() =>
                setError(
                  "Playback failed. TV codec or network may be unsupported.",
                )
              }
            />
            <p>
              {Math.floor(position / 60)}:
              {("0" + Math.floor(position % 60)).slice(-2)} /{" "}
              {Number.isFinite(duration)
                ? Math.floor(duration / 60) +
                  ":" +
                  ("0" + Math.floor(duration % 60)).slice(-2)
                : "—"}
            </p>
            <nav>
              {btn("toggle", "Play / Pause", () => {
                const v = player.current;
                if (!v) return;
                if (v.paused) {
                  const p = v.play();
                  if (p) p.catch(() => setError("Playback failed."));
                } else v.pause();
              })}
              {btn("rewind", "−10 s", () => {
                const v = player.current;
                if (v && isFinite(v.duration))
                  v.currentTime = Math.max(0, v.currentTime - 10);
              })}
              {btn("forward", "+10 s", () => {
                const v = player.current;
                if (v && isFinite(v.duration))
                  v.currentTime = Math.min(v.duration, v.currentTime + 10);
              })}
              {btn("volume", volume === 0 ? "Unmute" : "Mute", () => {
                const v = player.current;
                if (!v) return;
                const next = volume === 0 ? 1 : 0;
                v.volume = next;
                setVolume(next);
              })}
              {btn("restart", "Restart", () => {
                const v = player.current;
                if (v) {
                  v.currentTime = 0;
                  setPosition(0);
                }
              })}
              {btn("back", "Stop & Back", back)}
            </nav>
          </>
        )}
        {busy && <p role="status">Loading…</p>}
        {error && <p role="alert">{error}</p>}
      </section>
      <footer>
        ↑ ↓ ← → Navigate <span>OK Select · Back Return</span>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  window.location.search === "?diagnostics=1" ? <Diagnostics /> : <App />,
);
