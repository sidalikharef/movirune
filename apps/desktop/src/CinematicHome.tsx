import React, { useEffect, useRef, useState } from "react";
import { MetaBadges, TitleArt } from "@movirune/ui";
import type { Title } from "@movirune/types";
import {
  progressFraction,
  remainingLabel,
  type ContinueWatchingEntry,
} from "./cinematic";

export function MediaRail({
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
    el.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [items.length]);
  return (
    <section className="shelf">
      <header>
        <h2>{label}</h2>
        {!(edges.start && edges.end) && (
          <div className="shelf-nav">
            {[-1, 1].map((dir) => (
              <button
                type="button"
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
          </div>
        )}
      </header>
      <div ref={rail} className="rail">
        {items.map((item) => (
          <button
            type="button"
            className="poster"
            key={item.id}
            onClick={() => open(item)}
          >
            <img loading="lazy" decoding="async" src={item.poster} alt="" />
            <b>{item.title}</b>
            <span>
              {item.year} · {item.kind === "series" ? "Series" : "Film"}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Hero({
  item,
  slide,
  featured,
  saved,
  headingRef,
  onSlide,
  onDetails,
  onSources,
  onToggleSaved,
  onHold,
  onInteract,
}: {
  item: Title;
  slide: number;
  featured: Title[];
  saved: boolean;
  headingRef: React.RefObject<HTMLHeadingElement>;
  onSlide: (index: number) => void;
  onDetails: (item: Title) => void;
  onSources: (item: Title) => void;
  onToggleSaved: (id: string) => void;
  onHold: (held: boolean) => void;
  onInteract: () => void;
}) {
  useEffect(() => () => onHold(false), []);
  const release = (target: EventTarget | null, current: HTMLElement) => {
    if (target instanceof Node && current.contains(target)) return;
    onHold(false);
  };
  const runtime =
    item.kind === "series"
      ? item.episodes.length
        ? item.episodes.length + " episodes · " + item.minutes + " min"
        : item.minutes + " min episodes"
      : item.minutes + " min";
  return (
    <article
      className={"hero" + (item.id === "demo-0" ? " wide" : "")}
      onPointerEnter={() => onHold(true)}
      onPointerLeave={() => onHold(false)}
      onFocusCapture={() => onHold(true)}
      onBlurCapture={(event) => release(event.relatedTarget, event.currentTarget)}
      onPointerDown={() => {
        onHold(true);
        onInteract();
      }}
      onKeyDown={(event) => {
        onInteract();
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const left = event.key === "ArrowLeft" || event.keyCode === 37;
        const right = event.key === "ArrowRight" || event.keyCode === 39;
        if (!left && !right) return;
        if (featured.length < 2) return;
        event.preventDefault();
        onSlide((slide + (right ? 1 : featured.length - 1)) % featured.length);
      }}
    >
      <img key={item.id} className="scene" src={item.backdrop} alt="" />
      <div className="hero-shade" aria-hidden="true" />
      <div className="hero-copy">
        <small>Movirune · Fictional demo</small>
        <TitleArt title={item.title} headingRef={headingRef} className="hero-title" />
        <MetaBadges
          items={[
            { label: item.kind === "series" ? "Series" : "Film", tone: "type" as const },
            String(item.year),
            item.classification,
            ...item.genres,
            {
              key: "rating",
              label:
                item.year > 2026
                  ? "Unrated"
                  : `★ ${item.rating.toFixed(1)} · Movirune demo`,
              tone: "rating" as const,
            },
            { label: runtime, tone: "muted" as const },
          ]}
        />
        <div className="genres">{item.genres.join("  /  ")}</div>
        <p className="overview">{item.overview}</p>
        <div className="actions hero-actions">
          <button type="button" className="primary" onClick={() => onDetails(item)}>
            View details
          </button>
          <button type="button" onClick={() => onSources(item)}>
            View sources
          </button>
          <button
            type="button"
            aria-pressed={saved}
            className="secondary"
            onClick={() => onToggleSaved(item.id)}
          >
            {saved ? "✓ Saved" : "+ Watchlist"}
          </button>
        </div>
        {featured.length > 1 ? (
          <div className="dots" role="tablist" aria-label="Featured titles">
            {featured.map((title, index) => (
              <button
                type="button"
                key={title.id}
                aria-label={"Feature " + title.title}
                aria-pressed={index === slide}
                onClick={() => {
                  onInteract();
                  onSlide(index);
                }}
              />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function ResumeArtwork({ entry }: { entry: ContinueWatchingEntry }) {
  const src = entry.backdrop || entry.poster;
  return src ? (
    <img loading="lazy" decoding="async" src={src} alt="" />
  ) : (
    <span className="resume-placeholder" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor">
        <path d="M8 5v14l11-7z" />
      </svg>
    </span>
  );
}

export function ContinueWatchingShelf({
  entries,
  onResume,
  onRemove,
  onMarkWatched,
}: {
  entries: ContinueWatchingEntry[];
  onResume: (entry: ContinueWatchingEntry) => void;
  onRemove: (entry: ContinueWatchingEntry) => void;
  onMarkWatched: (entry: ContinueWatchingEntry) => void;
}) {
  if (!entries.length) return null;
  return (
    <section className="shelf continue-watching">
      <header>
        <h2>Continue Watching</h2>
      </header>
      <div className="rail continue-rail">
        {entries.map((entry) => {
          const fraction = progressFraction(entry);
          return (
            <article className="continue-card" key={entry.id}>
              <button
                type="button"
                className="continue-main"
                onClick={() => onResume(entry)}
                aria-label={"Resume " + entry.name}
              >
                <div className="continue-art">
                  <ResumeArtwork entry={entry} />
                  <span className="continue-progress" aria-hidden="true">
                    <span style={{ width: Math.round(fraction * 100) + "%" }} />
                  </span>
                </div>
                <div className="continue-copy">
                  <b>{entry.name}</b>
                  <span>
                    {entry.episode ? entry.episode : entry.local ? "Local media" : "Continue where you left off"}
                  </span>
                  <small>{remainingLabel(entry)}</small>
                </div>
              </button>
              <div
                className="continue-progress-bar"
                role="progressbar"
                aria-label={"Playback progress · " + entry.name}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(fraction * 100)}
              >
                <span style={{ width: Math.round(fraction * 100) + "%" }} />
              </div>
              <div className="continue-actions">
                <button type="button" className="primary" onClick={() => onResume(entry)}>
                  Resume
                </button>
                <button type="button" onClick={() => onMarkWatched(entry)}>
                  Mark watched
                </button>
                <button type="button" onClick={() => onRemove(entry)}>
                  Remove
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function FloatingResumeCard({
  entry,
  onResume,
  onDismiss,
}: {
  entry: ContinueWatchingEntry;
  onResume: (entry: ContinueWatchingEntry) => void;
  onDismiss: (id: string) => void;
}) {
  const fraction = progressFraction(entry);
  return (
    <div className="floating-resume" role="complementary" aria-label="Continue where you left off">
      <div className="floating-resume-art">
        <ResumeArtwork entry={entry} />
      </div>
      <div className="floating-resume-copy">
        <small>Continue where you left off</small>
        <b>{entry.name}</b>
        <span>
          {entry.episode ? entry.episode + " · " : ""}
          {remainingLabel(entry)}
        </span>
        <div
          className="floating-progress"
          role="progressbar"
          aria-label={"Playback progress · " + entry.name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(fraction * 100)}
        >
          <span style={{ width: Math.round(fraction * 100) + "%" }} />
        </div>
        <div className="actions">
          <button type="button" className="primary" onClick={() => onResume(entry)}>
            Resume
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss continue watching card"
            title="Dismiss"
            onClick={() => onDismiss(entry.id)}
          >
            ×
          </button>
        </div>
      </div>
    </div>
  );
}
