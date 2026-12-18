import React, { useEffect, useState, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Details } from "@movirune/ui";
import { capabilities } from "@movirune/player";

export function Diagnostics() {
  const [system, setSystem] = useState<Record<string, string>>({
    Runtime: "Browser preview",
  });
  useEffect(() => {
    if (isTauri())
      invoke<{ version: string; os: string; arch: string }>("diagnostics")
        .then(({ version, os, arch }) =>
          setSystem({
            Version: version,
            "Operating system": os,
            Architecture: arch,
          }),
        )
        .catch(() => setSystem({ Runtime: "Diagnostics unavailable" }));
  }, []);
  return (
    <>
      <Details
        values={{ ...system, ...capabilities(document.createElement("video")) }}
      />
      <p>WebView codec hints only. Linux Library reports the active mpv backend.</p>
    </>
  );
}

import "./transport.css";
type Track = {
  id: number;
  kind: "audio" | "sub";
  title: string;
  language: string;
  codec: string;
  channels: number | null;
  layout: string;
  default: boolean;
  selected: boolean;
};
type Playback = {
  embedded: boolean;
  tracks?: Track[];
  subtitle_delay: number | null;
  audio_delay: number | null;
  buffered: number | null;
  ao: string;

  paused: boolean;
  muted: boolean;
  buffering: boolean;
  position: number | null;
  duration: number | null;
  volume: number | null;
  speed: number | null;
  hw: string;
  video: string;
  audio: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  dropped: number | null;
};
type Control =
  | { audioTrack: number }
  | { subtitleTrack: number }
  | { audioDelay: number }
  | { subtitleDelay: number }
  | "loadSubtitle"
  | { fontSize: number }
  | { subtitleColor: number }
  | { subtitlePosition: number }
  | { aspect: number }
  | "status"
  | "pause"
  | "mute"
  | "stop"
  | "fullscreen"
  | "audio"
  | "subtitle"
  | { seek: number }
  | { volume: number }
  | { speed: number };
type LocalEntry = {
  id: string;
  name: string;
  position: number;
  duration: number;
  completed: boolean;
  missing?: boolean;
  ext?: string;
};
type ScanState = {
  running: boolean;
  scanned: number;
  indexed: number;
  missing: number;
  cancelled: boolean;
  message: string;
};
function clock(seconds: number | null) {
  if (seconds === null) return "–";
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}

export function Library({
  onProgress,
  stream,
}: {
  stream?: { id: string; name: string; close: () => void };
  onProgress?: (
    id: string,
    entry: {
      name: string;
      position: number;
      duration: number;
      completed: boolean;
    } | null,
  ) => void;
}) {
  const [linux, available] = useState(false);
  const [busy, playing] = useState(false);
  const [status, say] = useState("");
  const [items, setItems] = useState<LocalEntry[]>([]);
  const [query, setQuery] = useState("");
  const [folders, setFolders] = useState<{ id: string; name: string }[]>([]);
  const [scan, setScan] = useState<ScanState>();
  const [state, set] = useState<Playback | null>(null);
  const [seeking, seek] = useState<number>();
  const [subtitleError, subtitleMessage] = useState("");
  const [checking, check] = useState(false);
  const [polling, poll] = useState(true);
  const [failed, fail] = useState(false);
  const lastSave = useRef<{
    id: string;
    at: number;
    position: number;
    paused: boolean;
  }>();
  const [external, preferExternal] = useState(
    () => localStorage.getItem("movirune:external") === "yes",
  );
  const [current, setCurrent] = useState<string | undefined>(stream?.id);

  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);

  async function refresh(nextQuery = query) {
    if (!isTauri() || stream) return;
    try {
      const [list, dirs, scanState] = await Promise.all([
        invoke<LocalEntry[]>("local_media_list", { query: nextQuery }),
        invoke<{ id: string; name: string }[]>("local_folders"),
        invoke<ScanState>("local_scan_status"),
      ]);
      setItems(list);
      setFolders(dirs);
      setScan(scanState);
    } catch {
      /* local index may be unavailable outside desktop */
    }
  }

  useEffect(() => {
    void refresh();
  }, [query]);

  useEffect(() => {
    if (!scan?.running) return;
    const t = setInterval(() => {
      void refresh();
    }, 1000);
    return () => clearInterval(t);
  }, [scan?.running, query]);

  async function command(action: Control, media = current) {
    check(true);
    try {
      if (action === "loadSubtitle" || action === "stop") subtitleMessage("");
      const next = await invoke<Playback | null>("playback", { action });
      if (next && !state)
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(".transport")?.focus(),
        );
      set(next);
      fail(false);
      poll(!!next);
      const sample = next ?? state;
      if (media && sample?.duration && sample.position !== null) {
        const progress = {
          position: Math.min(
            Math.floor(sample.duration),
            Math.floor(sample.position),
          ),
          duration: Math.floor(sample.duration),
          completed:
            sample.position >=
            sample.duration - Math.min(2, sample.duration * 0.02),
        };
        const last = lastSave.current;
        const now = Date.now();
        if (
          !last ||
          last.id !== media ||
          !next ||
          (typeof action === "object" && "seek" in action) ||
          last.paused !== sample.paused ||
          (last.position !== progress.position &&
            (now - last.at >= 10000 || progress.completed))
        ) {
          lastSave.current = {
            id: media,
            position: progress.position,
            paused: sample.paused,
            at: now,
          };
          if (!stream) void invoke("local_media_progress", { id: media, ...progress }).catch(
            () => {
              lastSave.current = undefined;
              say("Local progress could not be saved.");
            },
          );
          const name = items.find((i) => i.id === media)?.name ?? "Local video";
          onProgress?.(media, { name, ...progress });
          if (progress.completed || action === "stop") void refresh();
        }
      }
      if (!next) {
        stream?.close();
        setCurrent(undefined);
        seek(undefined);
      }
      say(!next && action !== "status" ? "Player closed." : "");
    } catch {
      if (action === "loadSubtitle") {
        subtitleMessage("Choose a plain UTF-8 SRT under 1 MiB. Up to four files per session.");
        return;
      }
      poll(false);
      fail(true);
      say("Player unavailable. Retry or stop the player.");
    } finally {
      check(false);
    }
  }

  useEffect(() => {
    if (!linux || !polling || busy || checking) return;
    const timer = setTimeout(() => void command("status"), state ? 1000 : 0);
    return () => clearTimeout(timer);
  }, [linux, polling, busy, checking, state, current]);

  useEffect(() => {
    if (!state) return;
    function shortcut(e: KeyboardEvent) {
      if (
        !state ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented ||
        (e.target instanceof Element &&
          e.target.closest(
            "input,textarea,select,button,a,[contenteditable=true]",
          ))
      )
        return;
      const position = state.position ?? 0;
      const actions: Record<string, Control> = {
        " ": "pause",
        k: "pause",
        f: "fullscreen",
        m: "mute",
        escape: "stop",
        arrowleft: { seek: Math.max(0, Math.floor(position - 10)) },
        arrowright: {
          seek: Math.floor(Math.min(position + 10, state.duration ?? position)),
        },
        arrowup: { volume: Math.min(100, Math.round(state.volume ?? 0) + 5) },
        arrowdown: { volume: Math.max(0, Math.round(state.volume ?? 0) - 5) },
      };
      const action = actions[e.key.toLowerCase()];
      if (action) {
        e.preventDefault();
        if (!checking && !e.repeat) void command(action);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [state, checking, current]);

  async function play(entry: LocalEntry) {
    if (entry.missing) {
      say("File is missing. Refresh the folder or remove it.");
      return;
    }
    playing(true);
    try {
      const start = entry.completed ? 0 : entry.position;
      await invoke<boolean>("play_local", { id: entry.id, start, external });
      setCurrent(entry.id);
      say("Starting local playback…");
      await command("status", entry.id);
    } catch {
      say("Unable to play this local file.");
    } finally {
      playing(false);
    }
  }

  async function pickFile() {
    playing(true);
    say("Choose a local video file.");
    try {
      const selected = await invoke<LocalEntry | null>("choose_local_file");
      if (!selected) {
        say("Selection cancelled.");
      } else {
        await refresh();
        await play(selected);
      }
    } catch {
      say("Unable to play this local file.");
    } finally {
      playing(false);
    }
  }

  async function addFolder() {
    try {
      const picked = await invoke<{ id: string; name: string } | null>(
        "local_folder_pick",
      );
      if (picked) {
        say("Scanning folder…");
        await refresh();
      }
    } catch {
      say("Unable to add folder.");
    }
  }

  async function scanNow() {
    try {
      await invoke("local_scan", { folderId: null });
      await refresh();
    } catch {
      say("Scan unavailable.");
    }
  }

  async function cancelScan() {
    await invoke("local_scan_cancel").catch(() => {});
    await refresh();
  }

  async function remove(id: string) {
    await invoke("local_media_delete", { id }).catch(() => {});
    onProgress?.(id, null);
    await refresh();
  }

  async function toggleWatched(entry: LocalEntry) {
    const watched = !entry.completed;
    await invoke("local_media_set_watched", {
      id: entry.id,
      watched,
    }).catch(() => {});
    onProgress?.(entry.id, {
      name: entry.name,
      position: watched ? entry.duration : 0,
      duration: entry.duration || 1,
      completed: watched,
    });
    await refresh();
  }

  async function removeFolder(id: string) {
    await invoke("local_folder_remove", { id }).catch(() => {});
    await refresh();
  }

  return (
    <>
      {!stream && !state && (
        <>
          <h2>Local playback</h2>
          <p>
            Local files stay on this device. Paths are kept in native storage
            and never shown in the web view.
          </p>
          {!linux ? (
            <p>Requires the Linux desktop app.</p>
          ) : (
            <>
              <div className="actions">
                <label>
                  <input
                    type="checkbox"
                    checked={external}
                    onChange={(e) => {
                      preferExternal(e.currentTarget.checked);
                      localStorage.setItem(
                        "movirune:external",
                        e.currentTarget.checked ? "yes" : "no",
                      );
                    }}
                  />{" "}
                  Separate player window
                </label>
                <button
                  disabled={busy || checking}
                  onClick={() => void pickFile()}
                >
                  Open local MP4
                </button>
                <button disabled={busy} onClick={() => void addFolder()}>
                  Add folder
                </button>
                <button
                  disabled={busy || !!scan?.running}
                  onClick={() => void scanNow()}
                >
                  Refresh folders
                </button>
                {scan?.running && (
                  <button onClick={() => void cancelScan()}>Cancel scan</button>
                )}
              </div>
              {scan && (
                <p role="status">
                  {scan.message}
                  {scan.running || scan.scanned
                    ? ` · ${scan.indexed} indexed · ${scan.scanned} scanned`
                    : ""}
                  {scan.missing ? ` · ${scan.missing} missing` : ""}
                </p>
              )}
              <label>
                Search local library
                <input
                  aria-label="Search local library"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="File name"
                />
              </label>
              {folders.length > 0 && (
                <details>
                  <summary>Indexed folders</summary>
                  {folders.map((folder) => (
                    <div key={folder.id} className="actions">
                      <span>{folder.name}</span>
                      <button onClick={() => void removeFolder(folder.id)}>
                        Remove folder
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {items.length > 0 && (
                <section>
                  <h2>Local files</h2>
                  {items.map((entry) => (
                    <article key={entry.id}>
                      <b>{entry.name}</b>
                      <p>
                        {entry.missing
                          ? "Missing file"
                          : entry.completed
                            ? "Completed"
                            : entry.duration
                              ? `${entry.position} of ${entry.duration} seconds`
                              : "Not started"}
                      </p>
                      <div className="actions">
                        <button
                          disabled={busy || !!entry.missing}
                          onClick={() => void play(entry)}
                        >
                          {entry.position > 0 && !entry.completed
                            ? "Resume"
                            : "Play file"}
                        </button>
                        <button onClick={() => void toggleWatched(entry)}>
                          {entry.completed ? "Mark unwatched" : "Mark watched"}
                        </button>
                        <button onClick={() => void remove(entry.id)}>
                          Remove
                        </button>
                      </div>
                    </article>
                  ))}
                </section>
              )}
            </>
          )}
        </>
      )}
      {failed ? (
        <div className="actions">
          <button onClick={() => void command("status")}>Retry</button>
          <button onClick={() => void command("stop")}>Stop</button>
        </div>
      ) : state ? (
        <section className="transport" aria-label={stream ? "Stream player" : "Local player"} tabIndex={-1}>
          <h2>{stream?.name ?? items.find((i) => i.id === current)?.name ?? "Local video"}</h2>
          <small>
            {state.embedded ? "Movirune · X11" : "mpv · Separate window"}
          </small>
          <p>
            {state.buffering
              ? "Buffering"
              : state.paused
                ? "Paused"
                : "Playing"}{" "}
            · {clock(seeking ?? state.position)} / {clock(state.duration)}
          </p>
          {state.duration !== null && (
            <input
              aria-label="Seek in seconds"
              type="range"
              min="0"
              max={Math.floor(state.duration)}
              value={seeking ?? Math.floor(state.position ?? 0)}
              onInput={(e) => seek(+e.currentTarget.value)}
              onChange={(e) => {
                seek(undefined);
                void command({ seek: +e.currentTarget.value });
              }}
            />
          )}
          <div className="actions">
            <button onClick={() => void command("pause")}>
              {state.paused ? "Play" : "Pause"}
            </button>
            <button onClick={() => void command("stop")}>Stop</button>
            <button onClick={() => void command("fullscreen")}>
              Toggle fullscreen
            </button>
            <button onClick={() => void command("mute")}>
              {state.muted ? "Unmute" : "Mute"}
            </button>
            <button
              onClick={() =>
                void command({
                  seek: Math.max(0, Math.floor(state.position ?? 0) - 10),
                })
              }
            >
              −10 s
            </button>
            <button
              onClick={() =>
                void command({
                  seek: Math.floor(
                    Math.min((state.position ?? 0) + 10, state.duration ?? 0),
                  ),
                })
              }
            >
              +10 s
            </button>
          </div>
          <label>
            Volume{" "}
            <input
              type="range"
              min="0"
              max="100"
              value={state.volume ?? 0}
              onChange={(e) => void command({ volume: +e.currentTarget.value })}
            />
          </label>
          <div className="menus">
            <details>
              <summary>Picture</summary>
              {["Original", "16:9", "4:3", "2.39:1"].map((label, aspect) => (
                <button key={label} onClick={() => void command({ aspect })}>
                  {label}
                </button>
              ))}
            </details>
            <details>
              <summary>Captions</summary>
              <button disabled={checking} onClick={() => void command("loadSubtitle")}>
                Open SRT file
              </button>
              {subtitleError && <p role="alert">{subtitleError}</p>}
              <p>Plain UTF-8 text only. Embedded track styles may override these settings.</p>
              <p>Size{" "}
                {[28, 38, 48, 58].map((fontSize) => (
                  <button key={fontSize} onClick={() => void command({ fontSize })}>{fontSize}</button>
                ))}
              </p>
              <p>Color{" "}
                {["White", "Yellow", "Cyan"].map((name, subtitleColor) => (
                  <button key={name} onClick={() => void command({ subtitleColor })}>{name}</button>
                ))}
              </p>
              <p>Position{" "}
                {[100, 90, 80, 70].map((subtitlePosition) => (
                  <button key={subtitlePosition} onClick={() => void command({ subtitlePosition })}>{subtitlePosition}%</button>
                ))}
              </p>
            </details>
            <details>
              <summary>Speed · {state.speed}×</summary>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => (
                <button
                  key={speed}
                  aria-pressed={speed === state.speed}
                  onClick={() => void command({ speed })}
                >
                  {speed}×
                </button>
              ))}
            </details>
            {(["audio", "sub"] as const).map((kind) => {
              const rows = state.tracks?.filter((t) => t.kind === kind) ?? [];
              if (!rows.length) return null;
              const audio = kind === "audio";
              const delay = Math.round(
                1000 *
                  ((audio ? state.audio_delay : state.subtitle_delay) ?? 0),
              );
              return (
                <details key={kind}>
                  <summary>
                    {audio ? "Audio" : "Subtitles"} · {rows.length}
                  </summary>
                  {!audio && (
                    <button
                      aria-pressed={!rows.some((t) => t.selected)}
                      onClick={() => void command({ subtitleTrack: 0 })}
                    >
                      Off
                    </button>
                  )}
                  {rows.map((t) => (
                    <button
                      key={t.id}
                      aria-pressed={t.selected}
                      onClick={() =>
                        void command(
                          audio
                            ? { audioTrack: t.id }
                            : { subtitleTrack: t.id },
                        )
                      }
                    >
                      {[
                        t.language || "Track " + t.id,
                        t.title,
                        t.codec,
                        t.layout ||
                          (t.channels ? t.channels + " channels" : ""),
                        t.default ? "Default" : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </button>
                  ))}
                  <p>
                    Delay {delay} ms{" "}
                    {[-100, 100].map((delta) => (
                      <button
                        key={delta}
                        disabled={
                          Math.abs(delay + delta) > (audio ? 10000 : 60000)
                        }
                        onClick={() =>
                          void command(
                            audio
                              ? { audioDelay: delay + delta }
                              : { subtitleDelay: delay + delta },
                          )
                        }
                      >
                        {delta > 0 ? "+100" : "−100"} ms
                      </button>
                    ))}
                  </p>
                </details>
              );
            })}
            <details>
              <summary>mpv diagnostics</summary>
              <Details
                values={{
                  "Audio output": state.ao || "Unknown",
                  "Buffered to": clock(state.buffered ?? null),
                  Video: state.video || "Unknown",
                  Audio: state.audio || "Unknown",
                  Acceleration: state.hw || "Unknown",
                  Resolution: state.width
                    ? state.width + " × " + state.height
                    : "Unknown",
                  FPS: String(state.fps ?? "Unknown"),
                  "Dropped frames": String(state.dropped ?? "Unknown"),
                }}
              />
            </details>
          </div>
        </section>
      ) : null}
      <p role="status">{status}</p>
    </>
  );
}
