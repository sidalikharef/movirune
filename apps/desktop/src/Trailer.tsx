import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { trailerUrls, type TrailerRecord } from "./cinematic";

function command(frame: HTMLIFrameElement | null, func: string, args: unknown[] = []) {
  frame?.contentWindow?.postMessage(
    JSON.stringify({ event: "command", func, args }),
    "https://www.youtube-nocookie.com",
  );
}

export function FloatingTrailer({
  trailer,
  trailers,
  title,
  onSelect,
  onClose,
}: {
  trailer: TrailerRecord;
  trailers: TrailerRecord[];
  title: string;
  onSelect: (trailer: TrailerRecord) => void;
  onClose: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(75);
  const [expanded, setExpanded] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const urls = trailerUrls(trailer);
  const embed = urls.embed
    ? urls.embed +
      (typeof window !== "undefined" && window.location?.origin
        ? "&origin=" + encodeURIComponent(window.location.origin)
        : "")
    : undefined;

  useEffect(() => {
    setReady(false);
    setPlaying(true);
    setMuted(false);
  }, [trailer.Key]);

  useLayoutEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape" || event.key === "BrowserBack" || event.key === "GoBack") {
        event.preventDefault();
        event.stopPropagation();
        command(frame.current, "pauseVideo");
        command(frame.current, "stopVideo");
        onClose();
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      command(frame.current, "stopVideo");
    };
  }, [onClose]);

  function close() {
    command(frame.current, "pauseVideo");
    command(frame.current, "stopVideo");
    onClose();
  }
  function togglePlayback() {
    const next = !playing;
    setPlaying(next);
    command(frame.current, next ? "playVideo" : "pauseVideo");
  }
  function toggleMute() {
    const next = !muted;
    setMuted(next);
    command(frame.current, next ? "mute" : "unMute");
  }
  function changeVolume(value: number) {
    setVolume(value);
    setMuted(value === 0);
    command(frame.current, "setVolume", [value]);
    if (value > 0) command(frame.current, "unMute");
  }

  return (
    <div
      className={"floating-trailer" + (expanded ? " is-expanded" : "")}
      role="dialog"
      aria-modal="false"
      aria-label={"Trailer · " + title}
    >
      <header className="trailer-bar">
        <div>
          <small>{trailer.Site} · {trailer.Name}</small>
          <b>{title}</b>
        </div>
        <div className="trailer-actions">
          {trailers.length > 1 ? (
            <select
              aria-label="Choose trailer"
              value={trailer.Key}
              onChange={(event) => {
                const next = trailers.find((item) => item.Key === event.currentTarget.value);
                if (next) onSelect(next);
              }}
            >
              {trailers.map((item) => (
                <option key={item.Key} value={item.Key}>
                  {item.Name}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" aria-label="Close trailer" title="Close trailer" onClick={close}>
            Close
          </button>
        </div>
      </header>
      <div className="trailer-viewport">
        {embed ? (
          <>
            <iframe
              ref={frame}
              key={trailer.Key}
              src={embed}
              title={"Trailer · " + trailer.Name}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => setReady(true)}
            />
            {!ready ? (
              <div className="trailer-loading" role="status">
                Loading trailer…
              </div>
            ) : null}
          </>
        ) : (
          <div className="trailer-fallback" role="status">
            <b>Trailer playback unavailable in the embedded player.</b>
            <p>This provider does not offer a supported secure embed for this trailer.</p>
          </div>
        )}
      </div>
      <footer className="trailer-controls">
        <button type="button" aria-label={playing ? "Pause trailer" : "Play trailer"} onClick={togglePlayback} disabled={!embed}>
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" aria-label={muted ? "Unmute trailer" : "Mute trailer"} onClick={toggleMute} disabled={!embed}>
          {muted ? "Unmute" : "Mute"}
        </button>
        <label>
          Volume
          <input
            type="range"
            min="0"
            max="100"
            value={volume}
            aria-label="Trailer volume"
            disabled={!embed}
            onChange={(event) => changeVolume(+event.currentTarget.value)}
          />
        </label>
        <button type="button" aria-label={expanded ? "Compact trailer" : "Expand trailer"} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Compact" : "Expand"}
        </button>
        {urls.external ? (
          <a href={urls.external} target="_blank" rel="noreferrer">
            Open trailer externally
          </a>
        ) : null}
      </footer>
    </div>
  );
}
