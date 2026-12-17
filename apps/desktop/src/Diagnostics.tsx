import React, { useEffect, useState } from "react";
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
      <p>WebView codec hints only. Embedded playback is pending.</p>
    </>
  );
}

type Playback = {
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
}: {
  onProgress?: (id: string, entry: { name: string; position: number; duration: number; completed: boolean } | null) => void;
}) {
  const [linux, available] = useState(false);
  const [busy, playing] = useState(false);
  const [status, say] = useState("");
  const [items, setItems] = useState<LocalEntry[]>([]);
  const [query, setQuery] = useState("");
  const [folders, setFolders] = useState<{id:string;name:string}[]>([]);
  const [scan, setScan] = useState<ScanState>();
  const [state, set] = useState<Playback | null>(null);
  const [seeking, seek] = useState<number>();
  const [checking, check] = useState(false);
  const [polling, poll] = useState(true);
  const [failed, fail] = useState(false);
  const [current, setCurrent] = useState<string>();

  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);

  async function refresh(nextQuery = query) {
    if (!isTauri()) return;
    try {
      const [list, dirs, scanState] = await Promise.all([
        invoke<LocalEntry[]>("local_media_list", { query: nextQuery }),
        invoke<{id:string;name:string}[]>("local_folders"),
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

  async function command(action: Control) {
    check(true);
    try {
      const next = await invoke<Playback | null>("playback", { action });
      set(next);
      fail(false);
      poll(!!next);
      if (current && next && next.duration && next.position !== null) {
        const progress = {
          position: Math.floor(next.position),
          duration: Math.floor(next.duration),
          completed: Math.floor(next.position) >= Math.floor(next.duration),
        };
        void invoke("local_media_progress", { id: current, ...progress }).catch(
          () => {},
        );
        const name = items.find((i) => i.id === current)?.name ?? "Local video";
        onProgress?.(current, { name, ...progress });
        if (progress.completed || progress.position % 15 === 0)
          void refresh();
      }
      say(!next && action !== "status" ? "Player closed." : "");
    } catch {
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

  async function play(entry: LocalEntry) {
    if (entry.missing) {
      say("File is missing. Refresh the folder or remove it.");
      return;
    }
    playing(true);
    try {
      const start = entry.completed ? 0 : entry.position;
      await invoke<boolean>("play_local", { id: entry.id, start });
      setCurrent(entry.id);
      say("Starting local playback…");
      await command("status");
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
      const picked = await invoke<{id:string;name:string} | null>("local_folder_pick");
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
      <h2>Local playback</h2>
      <p>
        Local files stay on this device. Paths are kept in native storage and
        never shown in the web view.
      </p>
      {!linux ? (
        <p>Requires the Linux desktop app.</p>
      ) : (
        <>
          <div className="actions">
            <button disabled={busy || checking} onClick={() => void pickFile()}>
              Open local MP4
            </button>
            <button disabled={busy} onClick={() => void addFolder()}>
              Add folder
            </button>
            <button disabled={busy || !!scan?.running} onClick={() => void scanNow()}>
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
                  <button onClick={() => void removeFolder(folder.id)}>Remove folder</button>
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
                    <button disabled={busy || !!entry.missing} onClick={() => void play(entry)}>
                      {entry.position > 0 && !entry.completed ? "Resume" : "Play file"}
                    </button>
                    <button onClick={() => void toggleWatched(entry)}>
                      {entry.completed ? "Mark unwatched" : "Mark watched"}
                    </button>
                    <button onClick={() => void remove(entry.id)}>Remove</button>
                  </div>
                </article>
              ))}
            </section>
          )}
        </>
      )}
      {failed ? (
        <div className="actions">
          <button onClick={() => void command("status")}>Retry</button>
          <button onClick={() => void command("stop")}>Stop</button>
        </div>
      ) : state ? (
        <section aria-label="Local player">
          <p>
            {state.buffering ? "Buffering" : state.paused ? "Paused" : "Playing"}{" "}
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
            <button onClick={() => void command("audio")}>Cycle audio</button>
            <button onClick={() => void command("subtitle")}>
              Cycle subtitles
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
          <label>
            Speed{" "}
            <select
              value={state.speed ?? 1}
              onChange={(e) => void command({ speed: +e.currentTarget.value })}
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>mpv diagnostics</summary>
            <Details
              values={{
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
        </section>
      ) : null}
      <p role="status">{status}</p>
    </>
  );
}
