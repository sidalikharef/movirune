import React, { useEffect, useState, useRef } from "react";
import {
  AccountError,
  type Accounts,
  type Browse,
  type MediaRecord,
  type Results,
} from "@movirune/api-client";
import "./discovery.css";

type Props = {
  initialTitle?: string;
  api: Accounts;
  profile: string;
  saved: string[];
  hidden: string[];
  toggle: (key: "saved" | "hidden", id: string) => void;
  demo: () => void;
  addons: () => void;
};
const feeds: [string, Browse][] = [
  ["Trending movies", { kind: "movie", feed: "trending", page: 1 }],
  ["Trending series", { kind: "tv", feed: "trending", page: 1 }],
  ["Popular movies", { kind: "movie", feed: "popular", page: 1 }],
  ["Popular series", { kind: "tv", feed: "popular", page: 1 }],
  ["In cinemas", { kind: "movie", feed: "recent", page: 1 }],
  ["Upcoming movies", { kind: "movie", feed: "upcoming", page: 1 }],
  ["Documentaries", { kind: "movie", feed: "filter", genre: 99, page: 1 }],
];
const key = (label: string) => "live:" + label;
const image = (path: string, wide = false) =>
  /^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(path)
    ? "https://image.tmdb.org/t/p/" + (wide ? "w1280" : "w342") + path
    : "";
function details(id: string): Browse {
  const [, kind, num] = id.split(":");
  return {
    kind: kind === "tv" ? "tv" : "movie",
    feed: "details",
    id: Number(num),
    page: 1,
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
        <button className="poster" key={m.id} onClick={() => open(m)}>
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
  const { feedback, result } = usePage(
    api,
    profile,
    visible ? query : undefined,
  );
  return (
    <section ref={el} className="live-shelf">
      <h2>{title}</h2>
      {feedback}
      {result && <Strip items={result.Items} open={open} />}
    </section>
  );
}
export default function Discovery({
  initialTitle,
  api,
  profile,
  saved,
  hidden,
  toggle,
  demo,
  addons,
}: Props) {
  const selected = feeds.filter(([label]) => !hidden.includes(key(label)));
  const [query, change] = useState<Browse>();
  const [chosen, select] = useState<Browse | undefined>(() =>
    initialTitle ? details(initialTitle) : undefined,
  );
  const [season, pick] = useState<Browse>();
  const [slide, rotate] = useState(0);
  const [recent, remember] = useState<MediaRecord[]>([]);
  const [sources, source] = useState("");
  const first = selected[0];
  const current = chosen ?? query ?? first?.[1];
  const { result, feedback } = usePage(api, profile, current);
  const episodes = usePage(api, profile, season);
  const items = result?.Items ?? [];
  const hero = items[slide % Math.max(items.length, 1)];
  function reset() {
    rotate(0);
    pick(undefined);
    source("");
    window.scrollTo(0, 0);
  }
  function open(m: MediaRecord) {
    reset();
    select(details(m.id));
    remember((v) => [m, ...v.filter((x) => x.id !== m.id)].slice(0, 10));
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
        <details>
          <summary>Credits and shelf settings</summary>
          <a
            href="https://www.themoviedb.org/"
            rel="noreferrer"
            target="_blank"
          >
            <img
              loading="lazy"
              width="92"
              alt="TMDB"
              referrerPolicy="no-referrer"
              src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg"
            />
          </a>
          <p>
            This product uses the TMDB API but is not endorsed or certified by
            TMDB.
          </p>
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
            <input
              name="title"
              maxLength={100}
              type="search"
              placeholder="Search titles"
              aria-label="Title"
            />
            <select name="genre" aria-label="Genre">
              <option value="0">All genres</option>
              <option value="18">Drama</option>
              <option value="35">Comedy</option>
              <option value="99">Documentary</option>
              <option value="16">Animation</option>
            </select>
            <input
              type="number"
              min="1870"
              max="2200"
              name="year"
              aria-label="Release year"
              placeholder="Year"
            />
            <input
              name="language"
              pattern="[a-zA-Z]{2}"
              maxLength={2}
              aria-label="Language code"
              placeholder="Language (en)"
            />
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
            <button
              onClick={() => change({ ...current, page: current.page + 1 })}
            >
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
              <small>
                {chosen ? "Title details" : query ? "Search" : first[0]} · TMDB
              </small>
              <h1>{hero.Name}</h1>
              <div className="meta">
                {[
                  hero.Date,
                  hero.Language,
                  hero.Runtime > 0 ? hero.Runtime + " min" : "",
                  hero.Rating != null ? "★ " + hero.Rating.toFixed(1) : "",
                  ...(hero.Genres ?? []),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <p>{hero.Overview}</p>
              <div className="actions">
                {!chosen && (
                  <button className="primary" onClick={() => open(hero)}>
                    View details
                  </button>
                )}
                <button onClick={() => toggle("saved", hero.id)}>
                  {saved.includes(hero.id)
                    ? "Remove from watchlist"
                    : "+ Watchlist"}
                </button>
                {items.length > 1 && (
                  <button onClick={() => rotate((slide + 1) % items.length)}>
                    Next feature
                  </button>
                )}
              </div>
            </article>
            <section>
              {chosen ? (
                <>
                  {hero.Cast?.length ? (
                    <p>Cast · {hero.Cast.join(", ")}</p>
                  ) : null}
                  {hero.Crew?.length ? (
                    <p>Crew · {hero.Crew.join(", ")}</p>
                  ) : null}
                  {hero.Seasons?.map((s) => (
                    <button
                      key={s.Season}
                      onClick={() => {
                        source("");
                        pick({ ...chosen, season: s.Season });
                      }}
                    >
                      {s.Name || "Season " + s.Season}
                    </button>
                  ))}
                  {season && episodes.feedback}
                  {episodes.result?.Items[0]?.Episodes?.map((e) => (
                    <details key={e.ID}>
                      <summary>
                        {e.Number} · {e.Name}
                      </summary>
                      <p>{e.Overview}</p>
                      <button onClick={() => source(e.Name)}>
                        View sources
                      </button>
                    </details>
                  ))}
                  {chosen.kind === "movie" && (
                    <button onClick={() => source(hero.Name)}>
                      View sources
                    </button>
                  )}
                  {sources && (
                    <p role="status">
                      {sources} · No authorized playable sources available.
                    </p>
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
                .map(([title, query]) => (
                  <Shelf
                    key={title}
                    {...{ api, profile, query, title, open }}
                  />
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
    </div>
  );
}
