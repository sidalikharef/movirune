import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { demo } from "@movirune/api-client";
import type { Title, Shelf, Source } from "@movirune/types";
import { Brand } from "@movirune/ui";
import { Diagnostics } from "./Diagnostics";
import "./style.css";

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
  Library: "Your library is empty. Personal media imports are planned.",
  "Continue Watching": "No playback progress on this device.",
  "Add-ons":
    "No providers installed. Installation and permissions are still in development.",
  Profiles:
    "Local guest only. Accounts and separate viewing profiles are planned.",
};

function Rail({
  label,
  items,
  open,
}: {
  label: string;
  items: Title[];
  open: (item: Title) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  useEffect(() => {
    const el = rail.current!;
    const measure = () =>
      setEdges({
        start: el.scrollLeft < 1,
        end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
      });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener("scroll", measure);
    measure();
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [items.length]);
  return (
    <section>
      <header>
        <h2>{label}</h2>
        {!(edges.start && edges.end) &&
          [-1, 1].map((dir) => (
            <button
              key={dir}
              disabled={dir < 0 ? edges.start : edges.end}
              aria-label={(dir < 0 ? "Previous " : "Next ") + label}
              onClick={() => {
                const el = rail.current!;
                el.scrollBy({ left: dir * el.clientWidth * 0.78 });
              }}
            >
              {dir < 0 ? "‹" : "›"}
            </button>
          ))}
      </header>
      <div ref={rail} className="rail">
        {items.map((t) => (
          <button className="poster" key={t.id} onClick={() => open(t)}>
            <img loading="lazy" src={t.poster} alt="" />
            <b>{t.title}</b>
            <span>
              {t.year} · {t.kind}
            </span>
          </button>
        ))}
      </div>
    </section>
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

function Episodes({ item }: { item: Title }) {
  const [index, pick] = useState(0);
  const episode = item.episodes[index];
  return (
    <>
      {episode && (
        <section>
          <h2>Episodes</h2>
          <select
            aria-label="Season"
            value={episode.season}
            onChange={(e) =>
              pick(
                item.episodes.findIndex(
                  (x) => x.season === Number(e.target.value),
                ),
              )
            }
          >
            {Array.from(new Set(item.episodes.map((x) => x.season))).map(
              (n) => (
                <option key={n} value={n}>
                  Season {n}
                </option>
              ),
            )}
          </select>
          <div className="actions">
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
        </section>
      )}
      <Sources key={episode?.id ?? item.id} id={episode?.id ?? item.id} />
    </>
  );
}

const storage = "movirune:demo:v1";
function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "{}");
    const strings = (a: unknown): string[] =>
      Array.isArray(a) ? a.filter((v) => typeof v === "string") : [];
    return {
      saved: strings(saved.saved),
      hidden: strings(saved.hidden),
      error: false,
    };
  } catch {
    return { saved: [], hidden: [], error: true };
  }
}
function Shell({ items, rows }: Catalogue) {
  const [page, go] = useState<Page>("Home");
  const [expanded, expand] = useState(false);
  const [detail, select] = useState<Title>();
  const [slide, rotate] = useState(0);
  const [query, search] = useState("");
  const [matches, results] = useState(items);
  const [prefs, update] = useState(read);
  const [sources, check] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const featured = items.slice(0, 4);
  const item = detail ?? featured[slide];
  const saved = prefs.saved.includes(item.id);
  const shelves = Object.keys(rows) as Shelf[];
  function toggle(key: "saved" | "hidden", value: string) {
    const values = prefs[key];
    const next = {
      ...prefs,
      [key]: values.includes(value)
        ? values.filter((v) => v !== value)
        : [...values, value],
      error: false,
    };
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      next.error = true;
    }
    update(next);
  }
  function open(title?: Title, showSources = false) {
    select(title);
    check(showSources);
    window.scrollTo(0, 0);
    requestAnimationFrame(() =>
      heading.current?.focus({ preventScroll: true }),
    );
  }
  function navigate(next: Page) {
    go(next);
    expand(false);
    open();
  }
  useEffect(() => {
    let active = true;
    demo.search(query, "en").then((list) => {
      if (active) results(list);
    });
    return () => {
      active = false;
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
        {prefs.error && (
          <p role="alert">
            Device storage unavailable. Changes may only last this session.
          </p>
        )}
        {detail || page === "Home" ? (
          <>
            <article className={item.id === "demo-0" ? "wide" : ""}>
              <img key={item.id} className="scene" src={item.backdrop} alt="" />
              {detail && (
                <button className="back" onClick={() => open()}>
                  ← Back to {page}
                </button>
              )}
              <small>Movirune · Fictional demo</small>
              <h1 tabIndex={-1} ref={heading}>
                {item.title}
              </h1>
              <div className="meta">
                <b>★ {item.year > 2026 ? "Unrated" : item.rating}</b> ·{" "}
                {item.year} · {item.classification} · {item.minutes} min
                {item.kind === "series" ? " / episode" : ""} · {item.language}
              </div>
              <div>{item.genres.join("  /  ")}</div>
              <p>{item.overview}</p>
              {detail && item.director && (
                <p>
                  Director · {item.director}
                  <br />
                  Cast · {item.cast?.join(", ")}
                </p>
              )}
              <div className="actions">
                {!detail && (
                  <button className="primary" onClick={() => open(item)}>
                    View details
                  </button>
                )}
                <button
                  onClick={() => {
                    if (detail)
                      document.getElementById("sources")?.scrollIntoView();
                    else open(item, true);
                  }}
                >
                  View sources
                </button>
                <button
                  aria-pressed={saved}
                  onClick={() => toggle("saved", item.id)}
                >
                  {saved ? "✓ Saved" : "+ Watchlist"}
                </button>
              </div>
              {!detail && (
                <div className="dots">
                  {featured.map((t, i) => (
                    <button
                      key={t.id}
                      aria-label={"Feature " + t.title}
                      aria-pressed={i === slide}
                      onClick={() => rotate(i)}
                    />
                  ))}
                </div>
              )}
            </article>
            {detail ? (
              <>
                <div id="sources">
                  <Episodes key={item.id} item={item} />
                </div>
                <Rail
                  label="More to explore"
                  items={items.filter((x) => x.id !== item.id)}
                  open={open}
                />
              </>
            ) : (
              <>
                {shelves
                  .filter((k) => !prefs.hidden.includes(k))
                  .map((k) => (
                    <Rail
                      key={k}
                      label={k}
                      items={rows[k].map((id) =>
                        items.find((x) => x.id === id)!,
                      )}
                      open={open}
                    />
                  ))}
                {shelves.every((k) => prefs.hidden.includes(k)) && (
                  <button onClick={() => navigate("Settings")}>
                    Choose home rows
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <section className="page">
            <small>Movirune · Fictional demo</small>
            <h1 tabIndex={-1} ref={heading}>
              {page}
            </h1>
            {page === "Diagnostics" ? (
              <Diagnostics />
            ) : page === "Settings" ? (
              <>
                <h2>Home rows</h2>
                {shelves.map((k) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={!prefs.hidden.includes(k)}
                      onChange={() => toggle("hidden", k)}
                    />{" "}
                    {k}
                  </label>
                ))}
                <p>
                  Watchlist and row choices stay in this guest session’s device
                  storage. No analytics or account sync.
                </p>
                <button onClick={() => navigate("Diagnostics")}>
                  Device diagnostics
                </button>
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
                  <Rail
                    label={filtered.length + " titles"}
                    items={filtered}
                    open={open}
                  />
                ) : (
                  <p>
                    {page === "Watchlist"
                      ? "Save a title from Home to see it here."
                      : "No matching titles."}
                  </p>
                )}
              </>
            )}
          </section>
        )}
      </main>
    </>
  );
}
function App() {
  const [data, set] = useState<Catalogue>();
  const [failed, fail] = useState(false);
  function load() {
    fail(false);
    demo
      .catalogue("en")
      .then(set)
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
