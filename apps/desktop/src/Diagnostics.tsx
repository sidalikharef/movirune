import React, { useState, useEffect } from "react";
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
function clock(seconds: number | null) {
  if (seconds === null) return "–";
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}
export function Library() {
  const [linux, available] = useState(false);
  const [busy, playing] = useState(false);
  const [status, say] = useState("");
  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);
  const [state, set] = useState<Playback | null>(null);
  const [seeking, seek] = useState<number>();
  const [checking, check] = useState(false);
  const [polling, poll] = useState(true);
  const [failed, fail] = useState(false);
  async function command(action: Control) {
    check(true);
    try {
      const next = await invoke<Playback | null>("playback", { action });
      set(next);
      fail(false);
      poll(!!next);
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
  }, [linux, polling, busy, checking, state]);
  async function pick() {
    playing(true);
    say("Choose a local MP4.");
    try {
      if (await invoke<boolean>("local_mp4")) {
        say("Starting mpv…");
        await command("status");
      } else say("Selection cancelled.");
    } catch {
      say("Unable to play. Check mpv and Zenity and choose a valid local MP4.");
    } finally {
      playing(false);
    }
  }
  return (
    <>
      <h2>Local playback</h2>
      <p>
        Control a separate mpv window on Linux. Playback stays on this computer
        and does not update account history.
      </p>
      {!linux ? (
        <p>Requires the Linux desktop app.</p>
      ) : failed ? (
        <div className="actions">
          <button onClick={() => void command("status")}>Retry</button>
          <button onClick={() => void command("stop")}>Stop</button>
        </div>
      ) : !state ? (
        <button disabled={busy || checking} onClick={() => void pick()}>
          Open local MP4
        </button>
      ) : (
        <section aria-label="Local player">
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
      )}
      <p role="status">{status}</p>
    </>
  );
}
