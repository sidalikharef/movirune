import React, { useEffect, useReducer, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Details } from "@movirune/ui";
import { formatClock } from "./cinematic";
import { PlaybackLoading } from "./PlaybackLoading";
import {
  inactivityDelay,
  initialVisibility,
  reduceVisibility,
  type PlaybackPhase,
} from "./playerVisibility";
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
  forced?: boolean;
  external?: boolean;
};
type Playback = {
  embedded: boolean;
  session?: number;
  state?: string;
  transport?: string | null;
  video_codec?: string | null;
  pixel_format?: string | null;
  primaries?: string | null;
  gamma?: string | null;
  color_matrix?: string | null;
  display_fps?: number | null;
  audio_channels?: number | null;
  audio_rate?: number | null;
  audio_layout?: string | null;
  tracks?: Track[];
  audio_devices?: Array<{ name: string; description: string }>;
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
  seekable?: boolean;
  bitrate?: number | null;
  audio_codec?: string | null;
  audio_device?: string | null;
};
type Control =
  | { audioTrack: number }
  | { subtitleTrack: number }
  | { audioDelay: number }
  | { subtitleDelay: number }
  | { audioDevice: string }
  | { subtitleOutline: number }
  | { subtitleBackground: number }
  | { aspectMode: number }
  | "loadSubtitle"
  | { fontSize: number }
  | { subtitleColor: number }
  | { subtitlePosition: number }
  | { aspect: number }
  | { hwdec: number }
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
type P2pStream = { infoHash: string; fileHint?: string; fileIdx?: number; trackers?: string[]; optIn: boolean };
type P2pPlayResponse = { sessionId: string; fileName: string; fileSize: number; mediaExt: string };
type P2pStatus = { sessionId: string; state: string; progress: number; downloadedBytes: number; uploadedBytes: number; totalBytes: number; downloadSpeed: number; uploadSpeed: number; peers: number; fileName: string; fileSize: number; error: string | null };
export type PlayerStream = {
  id: string;
  local?: { id: string; start?: number; external?: boolean };
  p2p?: P2pStream;
  subtitle?: { url: string; label: string };
  subtitles?: Array<{ url: string; label: string }>;
  originalLanguage?: string;
  episodes?: Array<{ season: number; number: number; title: string; current?: boolean }>;
  onSelectEpisode?: (season: number, number: number) => void;
  start?: number;
  name: string;
  close: () => void;
  title?: string;
  episode?: string;
  source?: string;
  overview?: string;
  logo?: string;
  backdrop?: string;
  provider?: string;
  quality?: string;
  nextEpisode?: () => void;
  previousEpisode?: () => void;
  changeSource?: () => void;
  live?: {
    channelName: string;
    sourceName: string;
    programNow?: string;
    programNext?: string;
    onChannelUp?: () => void;
    onChannelDown?: () => void;
    onOpenSource?: () => void;
  };
};

const icons = {
  pause: "M8 5v14M16 5v14",
  play: "M7 5v14l12-7z",
  stop: "M6 6l12 12M18 6L6 18",
  fullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  volume: "M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6",
  mute: "M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6",
  back: "M9 6l-6 6 6 6M3 12h13a5 5 0 0 1 5 5",
  skipBack: "M11 6l-6 6 6 6M19 6l-6 6 6 6",
  skipForward: "M5 6l6 6-6 6M13 6l6 6-6 6",
  audio: "M4 10v4h3l4 4V6l-4 4zM15 9a4 4 0 0 1 0 6M17.5 6.5a8 8 0 0 1 0 11",
  captions: "M4 5h16v14H4zM7 11h4M13 11h4M7 14h3M12 14h5",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1",
  prev: "M6 5v14M19 6l-9 6 9 6z",
  next: "M18 5v14M5 6l9 6-9 6z",
  source: "M4 6h16M4 12h10M4 18h7M18 15l3 3-3 3",
  info: "M12 8h.01M11 12h1v5h1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  back10: "M4 10a8 8 0 1 1 1 5M4 5v5h5",
  forward10: "M20 10a8 8 0 1 0-1 5M20 5v5h-5",
};

function Icon({ path }: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

export function Library({
  onProgress,
  stream,
  onPlayerActive,
  autoResumeId,
  onResumeHandled,
  profile,
  preferredAudio,
  preferredSubtitles,
  autoplay,
}: {
  stream?: PlayerStream;
  profile?: string;
  preferredAudio?: string;
  preferredSubtitles?: string;
  autoplay?: boolean;
  onProgress?: (
    id: string,
    entry: {
      name: string;
      position: number;
      duration: number;
      completed: boolean;
    } | null,
  ) => void;
  onPlayerActive?: (active: boolean) => void;
  autoResumeId?: string;
  onResumeHandled?: () => void;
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
  const [p2pStatus, setP2pStatus] = useState<P2pStatus>();
  const [menu, setMenu] = useState<"audio" | "subtitles" | "settings" | "episodes" | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const settingsKey = "movirune:player:" + (profile || "guest");
  const [settings, setSettings] = useState<{
    volume?: number; subFont?: number; subPos?: number; subColor?: number;
    subOutline?: number; subBackground?: number; aspectMode?: number; audioDevice?: string;
  }>(() => {
    const defaults = { subFont: 48, subPos: 100, subColor: 0, subOutline: 2, subBackground: 50, aspectMode: 0 };
    try { const raw = localStorage.getItem(settingsKey); return raw ? { ...defaults, ...JSON.parse(raw) } : defaults; } catch { return defaults; }
  });
  const [checking, check] = useState(false);
  const [failed, fail] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const launchStartedAt = useRef(0);
  const [starting, setStarting] = useState<{ id: string; name: string }>();
  const [fullscreen, setFullscreen] = useState(false);
  const [visibility, dispatch] = useReducer(reduceVisibility, initialVisibility);
  const lastSave = useRef<{
    id: string;
    at: number;
    position: number;
    paused: boolean;
    completed: boolean;
  }>();
  const [external, preferExternal] = useState(
    () => localStorage.getItem("movirune:external") === "yes",
  );
  const [current, setCurrent] = useState<string | undefined>(stream?.id);
  const stateRef = useRef<Playback | null>(null);
  const visibilityRef = useRef(visibility);
  const timerRef = useRef<number>();
  const rootRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const hadState = useRef(false);
  const pollMisses = useRef(0);
  const lastActivity = useRef(0);
  const playerActiveRef = useRef(onPlayerActive);
  playerActiveRef.current = onPlayerActive;
  stateRef.current = state;
  visibilityRef.current = visibility;
  const phase: PlaybackPhase = failed
    ? "error"
    : state
      ? state.buffering
        ? "loading"
        : state.paused
          ? "paused"
          : "playing"
      : starting || stream
        ? "loading"
        : "idle";

  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);

  useEffect(() => {
    if (stream?.id) setCurrent(stream.id);
  }, [stream?.id]);

  const streamLaunched = useRef<string>();
  const p2pSession = useRef<string>();
  function stopPeerSession() {
    const id = p2pSession.current;
    p2pSession.current = undefined;
    if (id) void invoke("p2p_stop", { sessionId: id }).catch(() => {});
    else void invoke("p2p_stop_all").catch(() => {});
  }
  useEffect(() => {
    const p2pHash = stream?.p2p?.infoHash;
    const local = stream?.local;
    if (!stream?.source && !p2pHash && !local) { streamLaunched.current = undefined; return; }
    if (!isTauri()) return;
    const launchKey = stream.id + ":" + retryNonce + ":" + (stream.source ?? (local ? "local:" + local.id + ":" + (local.external ? "external" : "embedded") : "p2p:" + p2pHash + ":" + (stream.p2p?.fileIdx ?? "") + ":" + (stream.p2p?.fileHint ?? "")));
    launchStartedAt.current = Date.now();
    if (streamLaunched.current === launchKey) return;
    const previousLaunch = streamLaunched.current;
    const switchingStream = Boolean(previousLaunch && !previousLaunch.startsWith(stream.id + ":"));
    streamLaunched.current = launchKey;
    fail(false);
    if (switchingStream) {
      seek(undefined);
      set(null);
      setMenu(null);
      setInfoOpen(false);
    }
    setCurrent(stream.id);
    setP2pStatus(undefined);
    setStarting({ id: stream.id, name: stream.title ?? stream.name });
    say(local ? "Opening local media…" : p2pHash ? "Resolving torrent metadata…" : "Initializing native playback…");
    if (local) {
      void invoke<boolean>("play_local", {
        id: local.id,
        start: local.start ?? 0,
        external: local.external ?? false,
      }).catch(() => {
        fail(true);
        say("Unable to start this local file.");
        setStarting(undefined);
      });
      return;
    }
    if (p2pHash && stream.p2p) {
      void invoke<P2pPlayResponse>("p2p_play", {
        request: {
          info_hash: p2pHash,
          name: stream.title,
          file_hint: stream.p2p.fileHint,
          file_index: stream.p2p.fileIdx,
          trackers: stream.p2p.trackers ?? [],
          opt_in: stream.p2p.optIn,
          start: stream.start ?? 0,
          external,
        },
      }).then((response) => {
        p2pSession.current = response.sessionId;
        say("Torrent ready · starting native decoder…");
        setStarting(undefined);
      }).catch((error) => {
        fail(true);
        say(typeof error === "string" && error ? error.slice(0, 200) : "Unable to start the torrent stream.");
        setStarting(undefined);
      });
      return;
    }
    void (async () => {
      try {
        if (switchingStream) {
          await invoke("playback", { action: "stop" }).catch(() => undefined);
          await new Promise((resolve) => window.setTimeout(resolve, 140));
        }
        await invoke<boolean>("play_stream", {
          url: stream.source,
          start: stream.start ?? 0,
          external,
        });
      } catch {
        fail(true);
        say("Unable to start the selected stream.");
        setStarting(undefined);
      }
    })();
  }, [stream?.id, stream?.source, stream?.local?.id, stream?.local?.external, stream?.p2p?.infoHash, stream?.p2p?.fileHint, stream?.p2p?.fileIdx, stream?.start, external, retryNonce]);

  useEffect(() => {
    const active = Boolean(state || starting || stream);
    playerActiveRef.current?.(active);
  }, [state, starting, stream]);
  useEffect(
    () => () => {
      playerActiveRef.current?.(false);
    },
    [],
  );

  useEffect(() => {
    dispatch({ type: "phase", phase });
  }, [phase]);

  function clearInactivity() {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }
  function armInactivity(value = visibilityRef.current) {
    clearInactivity();
    const delay = inactivityDelay(value);
    if (delay === null) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      dispatch({ type: "inactivity" });
    }, delay);
  }
  useEffect(() => {
    armInactivity(visibility);
    if (controlsRef.current) {
      const element = controlsRef.current as HTMLDivElement & { inert?: boolean };
      element.inert = !visibility.controls;
    }
    return clearInactivity;
  }, [visibility]);

  function noteActivity() {
    const now = Date.now();
    if (now - lastActivity.current < 24) return;
    lastActivity.current = now;
    const currentVisibility = visibilityRef.current;
    if (currentVisibility.phase !== "playing" && currentVisibility.phase !== "paused") return;
    if (currentVisibility.controls && !currentVisibility.cinematicPause) {
      armInactivity(currentVisibility);
      return;
    }
    dispatch({ type: "activity" });
  }

  useEffect(() => {
    if (!state) return;
    const pointer = () => noteActivity();
    window.addEventListener("pointermove", pointer, { passive: true });
    window.addEventListener("pointerdown", pointer, { passive: true });
    window.addEventListener("wheel", pointer, { passive: true });
    window.addEventListener("touchstart", pointer, { passive: true });
    return () => {
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("pointerdown", pointer);
      window.removeEventListener("wheel", pointer);
      window.removeEventListener("touchstart", pointer);
    };
  }, [state !== null]);

  useEffect(() => {
    const focus = () => dispatch({ type: "windowFocus", focused: true });
    const blur = () => dispatch({ type: "windowFocus", focused: false });
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.add("native-video-active");
    return () => document.documentElement.classList.remove("native-video-active");
  }, []);
  useEffect(
    () => () => {
      clearInactivity();
      if (hadState.current) void invoke("playback", { action: "stop" }).catch(() => {});
      const id = p2pSession.current;
      p2pSession.current = undefined;
      if (id) void invoke("p2p_stop", { sessionId: id }).catch(() => {});
      else void invoke("p2p_stop_all").catch(() => {});
    },
    [],
  );
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("movirune-hidden", () => {
      if (disposed) return;
      void command("stop").finally(() => setStarting(undefined));
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; });
    return () => { disposed = true; unlisten?.(); };
  }, []);
  useEffect(() => {
    if (!stream?.p2p) { setP2pStatus(undefined); return; }
    let active = true;
    const poll = async () => {
      try {
        const list = await invoke<P2pStatus[]>("p2p_status");
        if (!active) return;
        const next = list.find((item) => item.sessionId === p2pSession.current) ?? list[0];
        if (next) setP2pStatus(next);
      } catch { /* status is best-effort while the session starts */ }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [stream?.p2p?.infoHash]);
  const subtitleLoaded = useRef<string>();
  useEffect(() => {
    if (!stream?.subtitle?.url) { subtitleLoaded.current = undefined; return; }
    if (!state || !isTauri()) return;
    const key = stream.id + ":" + stream.subtitle.url;
    if (subtitleLoaded.current === key) return;
    subtitleLoaded.current = key;
    void invoke<Playback | null>("load_subtitle_url", { url: stream.subtitle.url })
      .then(() => subtitleMessage((stream.subtitle?.label || "Remote subtitle") + " loaded."))
      .catch(() => subtitleMessage("The remote subtitle could not be loaded. Check the source or choose another subtitle file."));
  }, [state?.session, stream?.id, stream?.subtitle?.url]);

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
    if (action === "stop") stopPeerSession();
    try {
      if (action === "loadSubtitle" || action === "stop") subtitleMessage("");
      if (typeof action === "object" && "volume" in action) {
        const nextSettings = { ...settings, volume: action.volume };
        setSettings(nextSettings);
        try { localStorage.setItem(settingsKey, JSON.stringify(nextSettings)); } catch { /* storage full */ }
      }
      const next = await invoke<Playback | null>("playback", { action });
      if (action === "fullscreen" && next) setFullscreen((value) => !value);
      if (next && !stateRef.current) {
        requestAnimationFrame(() =>
          rootRef.current?.focus({ preventScroll: true }),
        );
      }
      if (next) {
        hadState.current = true;
        pollMisses.current = 0;
        setStarting(undefined);
      }
      set(next);
      fail(false);
      const sample = next ?? stateRef.current;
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
          (progress.completed && !last.completed) ||
          (last.position !== progress.position &&
            (now - last.at >= 10000 || progress.completed))
        ) {
          lastSave.current = {
            id: media,
            position: progress.position,
            paused: sample.paused,
            at: now,
            completed: progress.completed,
          };
          if (!stream)
            void invoke("local_media_progress", { id: media, ...progress }).catch(() => {
              lastSave.current = undefined;
              say("Local progress could not be saved.");
            });
          const name =
            items.find((item) => item.id === media)?.name ??
            stream?.title ??
            stream?.name ??
            "Local video";
          onProgress?.(media, { name, ...progress });
          if (progress.completed || action === "stop") void refresh();
        }
      }
      if (!next) {
        if (action === "stop" || hadState.current || !stream) {
          if (action === "status" && hadState.current && stream?.nextEpisode && autoplay && !autoAdvanced.current) {
            autoAdvanced.current = true;
            const advance = stream.nextEpisode;
            stream.close();
            setCurrent(undefined); seek(undefined); setStarting(undefined); setFullscreen(false);
            hadState.current = false; lastSave.current = undefined;
            window.setTimeout(() => advance(), 0);
            return;
          }
          stopPeerSession();
          stream?.close();
          setCurrent(undefined);
          seek(undefined);
          setStarting(undefined);
          setFullscreen(false);
          hadState.current = false;
          lastSave.current = undefined;
        } else {
          pollMisses.current += 1;
          const timeout = stream?.p2p ? 45000 : 15000;
          if (Date.now() - launchStartedAt.current > timeout) stopPeerSession();
        }
      }
      if (!next && action !== "status") say("Player closed.");
      else if (!next && stream && Date.now() - launchStartedAt.current > (stream.p2p ? 45000 : 15000)) {
        fail(true);
        say(stream.p2p && p2pStatus?.error ? p2pStatus.error : "Playback did not start. Check the source or retry.");
      } else if (next && !stateRef.current) say("");
    } catch {
      if (action === "loadSubtitle") {
        subtitleMessage(
          "Choose a plain UTF-8 SRT under 1 MiB. Up to four files per session.",
        );
        return;
      }
      fail(true);
      say("Player unavailable. Retry or stop the player.");
    } finally {
      check(false);
    }
  }

  useEffect(() => {
    if (!linux || busy || checking) return;
    if (!state && !stream && !current) return;
    const delay = state ? (state.paused && !state.buffering ? 2500 : 1000) : 300;
    const timer = setTimeout(() => void command("status"), delay);
    return () => clearTimeout(timer);
  }, [linux, busy, checking, state, current, stream]);

  useEffect(() => {
    if (!state) return;
    function closeBack() {
      if (menu !== null || infoOpen) {
        setMenu(null);
        setInfoOpen(false);
        return true;
      }
      if (fullscreen) {
        void command("fullscreen");
        return true;
      }
      void command("stop");
      return true;
    }
    function shortcut(e: KeyboardEvent) {
      if (!state || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      const editing = target?.closest("input,textarea,select,[contenteditable=true]");
      const back =
        e.key === "Escape" ||
        e.key === "BrowserBack" ||
        e.key === "GoBack" ||
        (e.key === "Backspace" && !editing) ||
        e.keyCode === 461 ||
        e.keyCode === 10009;
      if (back) {
        e.preventDefault();
        closeBack();
        return;
      }
      const interactive = target?.closest(
        "input,textarea,select,button,a,[contenteditable=true],[role=dialog]",
      );
      if (interactive) {
        const control = target?.closest("button,summary");
        const root = rootRef.current;
        const delta =
          e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
            : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (control && root && delta !== 0) {
          const focusables = Array.from(
            root.querySelectorAll<HTMLElement>(
              "button:not(:disabled),summary,select:not(:disabled),input:not(:disabled)",
            ),
          ).filter(
            (element) =>
              element.getClientRects().length > 0 &&
              !element.closest("[inert]") &&
              getComputedStyle(element).visibility !== "hidden",
          );
          const index = focusables.indexOf(control as HTMLElement);
          const next = focusables[Math.max(0, Math.min(focusables.length - 1, index + delta))];
          if (next && next !== control) {
            next.focus();
            noteActivity();
            e.preventDefault();
          }
        }
        return;
      }
      const position = state.position ?? 0;
      const actions: Record<string, Control> = {
        " ": "pause",
        k: "pause",
        f: "fullscreen",
        m: "mute",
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
        noteActivity();
        if (!e.repeat) void command(action);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [state, current, fullscreen, menu, infoOpen]);

  async function play(entry: LocalEntry) {
    if (entry.missing) {
      say("File is missing. Refresh the folder or remove it.");
      return;
    }
    playing(true);
    setStarting({ id: entry.id, name: entry.name });
    fail(false);
    say("Resolving local source…");
    try {
      const start = entry.completed ? 0 : entry.position;
      await invoke<boolean>("play_local", { id: entry.id, start, external });
      setCurrent(entry.id);
      say("Initializing decoder…");
      await command("status", entry.id);
    } catch {
      fail(true);
      say("Unable to play this local file.");
    } finally {
      setStarting(undefined);
      playing(false);
    }
  }

  const autoResumed = useRef<string>();
  useEffect(() => {
    if (!autoResumeId || !items.length || state || busy) return;
    if (autoResumed.current === autoResumeId) return;
    const entry = items.find((item) => item.id === autoResumeId);
    if (!entry || entry.missing) return;
    autoResumed.current = autoResumeId;
    onResumeHandled?.();
    void play(entry);
  }, [autoResumeId, items, state, busy]);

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

  useEffect(() => {
    dispatch({ type: "menu", open: menu !== null || infoOpen });
  }, [menu, infoOpen]);
  useEffect(() => {
    if (!menu && !infoOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".player-popover,.player-diagnostics,.player-icon,.player-glass-btn")) return;
      setMenu(null);
      setInfoOpen(false);
    };
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [menu, infoOpen]);
  useEffect(() => {
    setMenu(null);
    setInfoOpen(false);
    settingsApplied.current = false;
    preferencesApplied.current = false;
    autoAdvanced.current = false;
  }, [stream?.id]);
  const settingsApplied = useRef(false);
  const preferencesApplied = useRef(false);
  const autoAdvanced = useRef(false);
  async function retryPlayback() {
    stopPeerSession();
    await invoke("playback", { action: "stop" }).catch(() => undefined);
    fail(false);
    seek(undefined);
    set(null);
    setStarting({ id: stream?.id ?? current ?? "retry", name: stream?.title ?? stream?.name ?? "Playback" });
    setP2pStatus(undefined);
    setRetryNonce((value) => value + 1);
  }
  function changeSetting(patch: Partial<typeof settings>, action: Control) {
    const next = { ...settings, ...patch };
    setSettings(next);
    try { localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* storage full */ }
    void command(action);
  }
  function applyAppearance() {
    const actions: Control[] = [];
    if (settings.subFont !== undefined) actions.push({ fontSize: settings.subFont });
    if (settings.subPos !== undefined) actions.push({ subtitlePosition: settings.subPos });
    if (settings.subColor !== undefined) actions.push({ subtitleColor: settings.subColor });
    if (settings.subOutline !== undefined) actions.push({ subtitleOutline: settings.subOutline });
    if (settings.subBackground !== undefined) actions.push({ subtitleBackground: settings.subBackground });
    if (settings.aspectMode !== undefined) actions.push({ aspectMode: settings.aspectMode });
    if (settings.audioDevice) actions.push({ audioDevice: settings.audioDevice });
    if (actions.length) void (async () => { for (const action of actions) await invoke("playback", { action }).catch(() => undefined); })();
  }
  useEffect(() => {
    if (!state || settingsApplied.current) return;
    settingsApplied.current = true;
    applyAppearance();
    if (settings.volume !== undefined && Math.abs((state.volume ?? 0) - settings.volume) > 1) void command({ volume: settings.volume });
  }, [state]);
  useEffect(() => {
    if (!state || preferencesApplied.current || !state.tracks?.length) return;
    const loaded = state.state === "playing" || state.state === "paused" || state.state === "seeking";
    if (!loaded) return;
    preferencesApplied.current = true;
    const audio = state.tracks.filter((track) => track.kind === "audio");
    if (preferredAudio && !audio.some((track) => track.selected)) {
      const key = preferredAudio.toLowerCase();
      const match = audio.find((track) => track.language.toLowerCase() === key || track.language.toLowerCase().split("-")[0] === key);
      if (match) void command({ audioTrack: match.id });
    }
    const subtitles = state.tracks.filter((track) => track.kind === "sub");
    if (preferredSubtitles) {
      const key = preferredSubtitles.toLowerCase();
      if (key === "off" || key === "none") { if (subtitles.some((track) => track.selected)) void command({ subtitleTrack: 0 }); }
      else if (!subtitles.some((track) => track.selected)) {
        const match = subtitles.find((track) => track.language.toLowerCase() === key || track.language.toLowerCase().split("-")[0] === key);
        if (match) void command({ subtitleTrack: match.id });
      }
    }
  }, [state]);
  function leaveTo(callback?: () => void) {
    void command("stop").finally(() => callback?.());
  }
  function toggleFullscreen() { void command("fullscreen"); }

  const title =
    stream?.title ??
    stream?.name ??
    (current ? items.find((item) => item.id === current)?.name : undefined) ??
    "Local video";
  const episode = stream?.episode;
  const p2pDetail = p2pStatus
    ? [
        Math.round(p2pStatus.progress * 100) + "%",
        p2pStatus.peers + " peer" + (p2pStatus.peers === 1 ? "" : "s"),
        p2pStatus.downloadSpeed >= 0.005 ? p2pStatus.downloadSpeed.toFixed(2) + " MiB/s" : "",
        p2pStatus.state === "failed" && p2pStatus.error ? p2pStatus.error : "",
      ].filter(Boolean).join(" · ")
    : "";
  const sourceLabel = stream?.p2p
    ? "BitTorrent P2P" + (p2pDetail ? " · " + p2pDetail : "")
    : stream?.local
      ? "Local media"
      : stream?.source ??
        stream?.provider ??
        (stream
          ? "HTTPS stream"
          : state?.embedded
            ? "Movirune · native surface"
            : "External player");
  const overview = stream?.overview;
  const backdrop = stream?.backdrop;
  const logo = stream?.logo;
  const playingError = failed && !state;
  const loadingLocal = !state && !stream && starting;
  const loadingStream = !state && stream;
  const duration = state?.duration ?? null;
  const position = state?.position ?? null;
  const buffered = state?.buffered ?? null;
  const progressPercent =
    duration && duration > 0 && position !== null
      ? Math.max(0, Math.min(100, (position / duration) * 100))
      : 0;
  const bufferedPercent =
    duration && duration > 0 && buffered !== null && position !== null
      ? Math.max(0, Math.min(100, (Math.max(position, buffered) / duration) * 100))
      : progressPercent;

  if (loadingLocal || loadingStream || (playingError && stream)) {
    return (
      <>
        <PlaybackLoading
          title={stream?.title ?? stream?.name ?? starting?.name ?? title}
          episode={episode}
          source={sourceLabel}
          backdrop={backdrop}
          logo={logo}
          overview={overview}
          phase={
            playingError
              ? "failed"
              : starting
                ? "resolving"
                : "initializing"
          }
          detail={status || (stream?.p2p && p2pDetail ? p2pDetail : undefined)}
          onCancel={() => {
            fail(false);
            setStarting(undefined);
            void command("stop");
          }}
          onRetry={playingError ? () => void retryPlayback() : undefined}
          onChangeSource={() => void command("stop")}
          onCopyDiagnostics={() => {
            const report = { source: stream?.p2p ? "p2p" : stream?.local ? "local" : "https", state: stateRef.current?.state ?? "unavailable", transport: stateRef.current?.transport ?? null, p2p: p2pStatus ? { state: p2pStatus.state, peers: p2pStatus.peers, error: p2pStatus.error } : null, error: status };
            void navigator.clipboard?.writeText(JSON.stringify(report, null, 2)).catch(() => undefined);
          }}
        />
        <p role="status">{status}</p>
      </>
    );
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
      {failed && !state && !stream && !starting ? (
        <div className="actions">
          <button
            onClick={() => {
              fail(false);
              void command("status");
            }}
          >
            Retry
          </button>
          <button onClick={() => void command("stop")}>Stop</button>
        </div>
      ) : null}
      {state ? (
        <section
          ref={rootRef}
          className={
            "transport player-surface" +
            (state.embedded ? " is-embedded" : "") +
            (visibility.controls ? "" : " is-inactive") +
            (visibility.cinematicPause ? " is-cinematic-pause" : "")
          }
          aria-label={stream ? "Stream player" : "Local player"}
          tabIndex={-1}
          style={{ cursor: visibility.cursor ? undefined : "none" }}
          onPointerMove={noteActivity}
          onPointerDown={noteActivity}
          onDoubleClick={(event) => {
            if (event.target instanceof Element && event.target.closest("button,input,select,label,a,[role=dialog],.player-popover")) return;
            toggleFullscreen();
          }}
          onKeyDown={noteActivity}
        >
          {state.buffering || state.state === "buffering" || state.state === "initializing" || state.state === "seeking" ? (
            <div className="player-buffer-chip" role="status">
              <span className="mv-spinner" aria-hidden="true" />
              {state.state === "seeking" ? "Seeking…" : state.state === "initializing" ? "Opening media…" : "Buffering…"}
            </div>
          ) : null}
          <div
            ref={controlsRef}
            className="player-chrome"
            aria-hidden={!visibility.controls}
          >
            <header className="player-top" aria-label="Playback actions">
              <div className="player-top-left">
                <button
                  type="button"
                  className="player-glass-btn"
                  aria-label="Back"
                  title="Back to source selection"
                  onClick={() => void command("stop")}
                >
                  <Icon path={icons.back} />
                  <span>Back</span>
                </button>
                <div className="player-heading">
                  <span className="player-eyebrow">{stream?.live ? "Live TV" : episode ? "Now playing" : "Playing"}</span>
                  <strong>{stream?.live ? stream.live.channelName : title}</strong>
                  {stream?.live ? <small>{[stream.live.programNow, stream.live.sourceName].filter(Boolean).join(" · ")}</small> : episode ? <small>{episode}</small> : null}
                </div>
              </div>
              <div className="player-top-right">
                <span className="player-state-chip">
                  {fullscreen ? "Fullscreen" : "Windowed"} ·{" "}
                  {state.buffering ? "Buffering" : state.paused ? "Paused" : "Playing"}
                </span>
                <button
                  type="button"
                  className="player-glass-btn"
                  aria-label="Toggle fullscreen"
                  title="Toggle fullscreen (F)"
                  onClick={toggleFullscreen}
                >
                  <Icon path={icons.fullscreen} />
                  <span>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</span>
                </button>
              </div>
            </header>
            <div
              className="player-bottom"
              onFocusCapture={(event) => {
                const target = event.target;
                dispatch({
                  type: "controlFocus",
                  focused:
                    target instanceof Element && target.matches(":focus-visible"),
                });
              }}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node))
                  dispatch({ type: "controlFocus", focused: false });
              }}
            >
              <div className="player-timeline-row">
                <span className="player-time" aria-label="Current position">
                  {formatClock(seeking ?? position)}
                </span>
                <div className="timeline">
                  <div className="timeline-track" aria-hidden="true">
                    <span className="timeline-buffered" style={{ width: bufferedPercent + "%" }} />
                    <span className="timeline-played" style={{ width: progressPercent + "%" }} />
                  </div>
                  {duration !== null && state.seekable !== false ? (
                    <input
                      aria-label="Seek in seconds"
                      type="range"
                      min="0"
                      max={Math.floor(duration)}
                      value={seeking ?? Math.floor(position ?? 0)}
                      onPointerDown={() => dispatch({ type: "seeking", active: true })}
                      onPointerUp={() => dispatch({ type: "seeking", active: false })}
                      onInput={(event) => {
                        dispatch({ type: "activity" });
                        seek(+event.currentTarget.value);
                      }}
                      onChange={(event) => {
                        const target = +event.currentTarget.value;
                        seek(undefined);
                        dispatch({ type: "seeking", active: false });
                        void command({ seek: target });
                      }}
                    />
                  ) : (
                    <span className="timeline-unknown" role="presentation" />
                  )}
                </div>
                <span className="player-time right" aria-label="Remaining time">
                  {duration !== null
                    ? "-" + formatClock(Math.max(0, duration - (seeking ?? position ?? 0)))
                    : "–"}
                </span>
              </div>
              <div className="player-status-row">
                <span>
                  {stream?.live ? <span className="mv-live-badge">LIVE</span> : null}
                  {" "}
                  {state.buffering
                    ? "Buffering"
                    : state.paused
                      ? "Paused"
                      : stream?.live
                        ? "Live channel"
                        : duration === null
                          ? "Live or duration unavailable"
                          : state.seekable === false
                            ? "Live / non-seekable"
                            : "Playing"}
                </span>
                <span>
                  {stream?.live
                    ? (stream.live.programNext ? "Next: " + stream.live.programNext : stream.live.programNow ?? "Live stream")
                    : formatClock(position) + " / " + formatClock(duration)}
                </span>
              </div>
              <div className="player-control-bar">
                <div className="player-controls left" role="group" aria-label="Transport controls">
                  {stream?.live?.onChannelUp ? (
                    <button type="button" className="player-icon" aria-label="Previous live channel" title="Previous channel" onClick={stream.live.onChannelUp}>
                      <Icon path={icons.prev} />
                    </button>
                  ) : null}
                  {stream?.previousEpisode ? (
                    <button type="button" className="player-icon" aria-label="Previous episode" title="Previous episode" onClick={() => leaveTo(stream.previousEpisode)}>
                      <Icon path={icons.prev} />
                    </button>
                  ) : null}
                  <button type="button" className="player-icon" aria-label="Skip back 10 seconds" title="Skip back 10 seconds" onClick={() => void command({ seek: Math.max(0, Math.floor((position ?? 0) - 10)) })}>
                    <Icon path={icons.back10} />
                  </button>
                  <button type="button" className="player-icon primary-control" aria-label={state.paused ? "Play" : "Pause"} title={state.paused ? "Play (Space)" : "Pause (Space)"} onClick={() => void command("pause")}>
                    <Icon path={state.paused ? icons.play : icons.pause} />
                  </button>
                  {stream?.live?.onChannelDown ? (
                    <button type="button" className="player-icon" aria-label="Next live channel" title="Next channel" onClick={stream.live.onChannelDown}>
                      <Icon path={icons.next} />
                    </button>
                  ) : null}
                  <button type="button" className="player-icon" aria-label="Skip forward 10 seconds" title="Skip forward 10 seconds" onClick={() => void command({ seek: Math.floor(Math.min((position ?? 0) + 10, duration ?? (position ?? 0) + 10)) })}>
                    <Icon path={icons.forward10} />
                  </button>
                  {stream?.nextEpisode ? (
                    <button type="button" className="player-icon" aria-label="Next episode" title="Next episode" onClick={() => leaveTo(stream.nextEpisode)}>
                      <Icon path={icons.next} />
                    </button>
                  ) : null}
                </div>
                <div className="player-controls right" role="group" aria-label="Playback options">
                  <button type="button" className="player-icon" aria-label={state.muted ? "Unmute" : "Mute"} title={state.muted ? "Unmute (M)" : "Mute (M)"} onClick={() => void command("mute")}>
                    <Icon path={state.muted ? icons.mute : icons.volume} />
                  </button>
                  <label className="volume-control compact">
                    <span className="sr-only">Volume</span>
                    <input type="range" aria-label="Volume" min="0" max="100" value={Math.round(state.volume ?? 0)} onChange={(event) => void command({ volume: +event.currentTarget.value })} />
                  </label>
                  <button type="button" className={"player-icon" + (menu === "audio" ? " active" : "")} aria-label="Audio tracks" aria-haspopup="dialog" aria-expanded={menu === "audio"} title="Audio and output" onClick={() => setMenu(menu === "audio" ? null : "audio")}>
                    <Icon path={icons.audio} />
                  </button>
                  <button type="button" className={"player-icon" + (menu === "subtitles" ? " active" : "")} aria-label="Subtitles" aria-haspopup="dialog" aria-expanded={menu === "subtitles"} title="Subtitles" onClick={() => setMenu(menu === "subtitles" ? null : "subtitles")}>
                    <Icon path={icons.captions} />
                  </button>
                  {stream?.episodes?.length ? (
                    <button type="button" className={"player-icon" + (menu === "episodes" ? " active" : "")} aria-label="Episodes" aria-haspopup="dialog" aria-expanded={menu === "episodes"} title="Episodes" onClick={() => setMenu(menu === "episodes" ? null : "episodes")}>
                      <Icon path={icons.next} />
                    </button>
                  ) : null}
                  <button type="button" className="player-icon" aria-label={stream?.live ? "Browse live channels" : "Change source"} title={stream?.live ? "Browse live channels" : "Change source"} onClick={() => { if (stream?.live) leaveTo(stream.live.onOpenSource ?? stream.close); else leaveTo(stream?.changeSource); }}>
                    <Icon path={icons.source} />
                  </button>
                  <button type="button" className={"player-icon" + (menu === "settings" ? " active" : "")} aria-label="Playback settings" aria-haspopup="dialog" aria-expanded={menu === "settings"} title="Playback settings" onClick={() => setMenu(menu === "settings" ? null : "settings")}>
                    <Icon path={icons.settings} />
                  </button>
                </div>
              </div>
              {subtitleError ? <p className="player-error" role="alert">{subtitleError}</p> : null}
            </div>
          </div>
          {menu === "audio" ? (
            <div className="player-popover" role="dialog" aria-label="Audio tracks" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Audio</strong><button type="button" className="player-popover-close" aria-label="Close audio panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                {(state.tracks ?? []).filter((track) => track.kind === "audio").map((track) => (
                  <button type="button" key={track.id} className={"player-option" + (track.selected ? " selected" : "")} aria-pressed={track.selected} onClick={() => void command({ audioTrack: track.id })}>
                    <span className="player-option-copy"><b>{[track.language || "Unknown language", track.title].filter(Boolean).join(" · ")}</b><small>{[stream?.originalLanguage && track.language.toLowerCase().startsWith(stream.originalLanguage.toLowerCase().slice(0, 2)) ? "Original language" : "", track.codec, track.layout || (track.channels ? track.channels + " channels" : ""), track.default ? "Default" : ""].filter(Boolean).join(" · ") || "Audio track " + track.id}</small></span>
                    {track.selected ? <span className="player-option-check">✓</span> : null}
                  </button>
                ))}
                {!(state.tracks ?? []).some((track) => track.kind === "audio") ? <p className="player-popover-note">No audio tracks reported yet.</p> : null}
                <div className="player-setting-block">
                  <span>Audio output</span>
                  <select aria-label="Audio output device" value={state.audio_device || settings.audioDevice || "auto"} onChange={(event) => changeSetting({ audioDevice: event.currentTarget.value }, { audioDevice: event.currentTarget.value })}>
                    {!(state.audio_devices ?? []).some((device) => device.name === "auto") ? <option value="auto">Automatic</option> : null}
                    {(state.audio_devices ?? []).map((device) => <option key={device.name} value={device.name}>{device.description || device.name}</option>)}
                  </select>
                </div>
                <div className="player-setting-block">
                  <span>Audio delay · {Math.round(1000 * (state.audio_delay ?? 0))} ms</span>
                  <div className="player-chip-row">
                    {[-500, -100, 100, 500].map((delta) => {
                      const current = Math.round(1000 * (state.audio_delay ?? 0));
                      return <button type="button" key={delta} className="player-chip" onClick={() => void command({ audioDelay: Math.max(-10000, Math.min(10000, current + delta)) })}>{delta > 0 ? "+" + delta : delta}</button>;
                    })}
                    <button type="button" className="player-chip" onClick={() => void command({ audioDelay: 0 })}>Reset</button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          {menu === "subtitles" ? (
            <div className="player-popover" role="dialog" aria-label="Subtitles" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Subtitles</strong><button type="button" className="player-popover-close" aria-label="Close subtitles panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                <button type="button" className={"player-option" + (!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected) ? " selected" : "")} aria-pressed={!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected)} onClick={() => void command({ subtitleTrack: 0 })}><span className="player-option-copy"><b>Off</b><small>Hide all subtitles</small></span>{!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected) ? <span className="player-option-check">✓</span> : null}</button>
                {(state.tracks ?? []).filter((track) => track.kind === "sub").map((track) => (
                  <button type="button" key={track.id} className={"player-option" + (track.selected ? " selected" : "")} aria-pressed={track.selected} onClick={() => void command({ subtitleTrack: track.id })}>
                    <span className="player-option-copy"><b>{[track.language || "Unknown language", track.title].filter(Boolean).join(" · ")}</b><small>{[track.external ? "External" : "Embedded", track.forced ? "Forced" : "", /sdh|cc/i.test(track.title) ? "SDH/CC" : "", track.codec, track.default ? "Default" : ""].filter(Boolean).join(" · ") || "Subtitle track " + track.id}</small></span>
                    {track.selected ? <span className="player-option-check">✓</span> : null}
                  </button>
                ))}
                <button type="button" className="player-secondary" disabled={checking} onClick={() => void command("loadSubtitle")}>Open local subtitle file…</button>
                {(stream?.subtitles ?? []).length ? <div className="player-setting-block"><span>Available external subtitles</span>{stream!.subtitles!.map((item) => <button type="button" key={item.url} className="player-option" onClick={() => { void invoke("load_subtitle_url", { url: item.url }).then(() => void command("status")).catch(() => subtitleMessage("The remote subtitle could not be loaded.")); }}><span className="player-option-copy"><b>{item.label || "External subtitle"}</b><small>Fetched locally from the provider</small></span></button>)}</div> : null}
                <div className="player-setting-block">
                  <span>Subtitle appearance</span>
                  <label className="player-range-row"><span>Size</span><input type="range" aria-label="Subtitle size" min="20" max="72" step="2" value={settings.subFont ?? 48} onChange={(event) => changeSetting({ subFont: +event.currentTarget.value }, { fontSize: +event.currentTarget.value })} /></label>
                  <label className="player-range-row"><span>Position</span><input type="range" aria-label="Subtitle position" min="60" max="100" step="5" value={settings.subPos ?? 100} onChange={(event) => changeSetting({ subPos: +event.currentTarget.value }, { subtitlePosition: +event.currentTarget.value })} /></label>
                  <label className="player-range-row"><span>Outline</span><input type="range" aria-label="Subtitle outline" min="0" max="6" step="1" value={settings.subOutline ?? 2} onChange={(event) => changeSetting({ subOutline: +event.currentTarget.value }, { subtitleOutline: +event.currentTarget.value })} /></label>
                  <label className="player-range-row"><span>Background</span><input type="range" aria-label="Subtitle background opacity" min="0" max="100" step="5" value={settings.subBackground ?? 50} onChange={(event) => changeSetting({ subBackground: +event.currentTarget.value }, { subtitleBackground: +event.currentTarget.value })} /></label>
                  <div className="player-chip-row" role="group" aria-label="Subtitle color">{[["White", 0], ["Yellow", 1], ["Cyan", 2]].map(([label, index]) => <button type="button" key={String(label)} className={"player-chip" + ((settings.subColor ?? 0) === index ? " selected" : "")} onClick={() => changeSetting({ subColor: Number(index) }, { subtitleColor: Number(index) })}>{String(label)}</button>)}</div>
                </div>
                <div className="player-setting-block">
                  <span>Subtitle timing · {Math.round(1000 * (state.subtitle_delay ?? 0))} ms</span>
                  <div className="player-chip-row">
                    {[-500, -100, 100, 500].map((delta) => { const current = Math.round(1000 * (state.subtitle_delay ?? 0)); return <button type="button" key={delta} className="player-chip" onClick={() => void command({ subtitleDelay: Math.max(-60000, Math.min(60000, current + delta)) })}>{delta > 0 ? "+" + delta : delta}</button>; })}
                    <button type="button" className="player-chip" onClick={() => void command({ subtitleDelay: 0 })}>Reset</button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          {menu === "settings" ? (
            <div className="player-popover settings" role="dialog" aria-label="Playback settings">
              <div className="player-popover-head"><strong>Playback settings</strong><button type="button" className="player-popover-close" aria-label="Close playback settings" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                <div className="player-setting-block"><span>Playback speed · {state.speed ?? 1}×</span><div className="player-chip-row">{[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => <button type="button" key={speed} className={"player-chip" + ((state.speed ?? 1) === speed ? " selected" : "")} onClick={() => void command({ speed })}>{speed}×</button>)}</div></div>
                <div className="player-setting-block"><span>Aspect ratio</span><div className="player-chip-row">{[["Original", 0], ["16:9", 1], ["4:3", 2], ["2.39:1", 3]].map(([label, index]) => <button type="button" key={String(label)} className="player-chip" onClick={() => void command({ aspect: Number(index) })}>{String(label)}</button>)}</div></div>
                <div className="player-setting-block"><span>Video fit</span><div className="player-chip-row">{[["Fit", 0], ["Fill", 1], ["Original size", 2]].map(([label, index]) => <button type="button" key={String(label)} className={"player-chip" + ((settings.aspectMode ?? 0) === Number(index) ? " selected" : "")} onClick={() => changeSetting({ aspectMode: Number(index) }, { aspectMode: Number(index) })}>{String(label)}</button>)}</div></div>
                <div className="player-setting-block"><span>Hardware decoding · {state.hw || "Unknown"}</span><div className="player-chip-row"><button type="button" className="player-chip" onClick={() => void command({ hwdec: 0 })}>Auto-safe</button><button type="button" className="player-chip" onClick={() => void command({ hwdec: 1 })}>Software</button></div></div>
                <div className="player-setting-block"><span>Audio / subtitle sync</span><div className="player-chip-row"><button type="button" className="player-chip" onClick={() => void command({ audioDelay: Math.max(-10000, Math.round(1000 * (state.audio_delay ?? 0)) - 100) })}>Audio −100 ms</button><button type="button" className="player-chip" onClick={() => void command({ audioDelay: Math.min(10000, Math.round(1000 * (state.audio_delay ?? 0)) + 100) })}>Audio +100 ms</button><button type="button" className="player-chip" onClick={() => void command({ subtitleDelay: Math.max(-60000, Math.round(1000 * (state.subtitle_delay ?? 0)) - 100) })}>Subtitle −100 ms</button><button type="button" className="player-chip" onClick={() => void command({ subtitleDelay: Math.min(60000, Math.round(1000 * (state.subtitle_delay ?? 0)) + 100) })}>Subtitle +100 ms</button></div></div>
                <div className="player-setting-block"><span>Advanced</span><div className="player-chip-row"><button type="button" className={"player-chip" + (infoOpen ? " selected" : "")} onClick={() => setInfoOpen((value) => !value)}>Playback diagnostics</button><button type="button" className="player-chip" onClick={() => leaveTo(stream?.changeSource)}>Change source</button></div></div>
              </div>
            </div>
          ) : null}
          {menu === "episodes" && stream?.episodes?.length ? (
            <div className="player-popover" role="dialog" aria-label="Episodes">
              <div className="player-popover-head"><strong>Episodes</strong><button type="button" className="player-popover-close" aria-label="Close episodes panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                {stream.episodes.map((item) => (
                  <button type="button" key={item.season + ":" + item.number} className={"player-option" + (item.current ? " selected" : "")} onClick={() => leaveTo(() => stream.onSelectEpisode?.(item.season, item.number))}>
                    <span className="player-option-copy"><b>S{item.season} E{item.number} · {item.title}</b><small>{item.current ? "Now playing" : "Play episode"}</small></span>
                    {item.current ? <span className="player-option-check">✓</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {infoOpen ? (
            <aside className="player-diagnostics" role="dialog" aria-label="Playback information">
              <div className="player-popover-head"><strong>Playback diagnostics</strong><button type="button" className="player-popover-close" aria-label="Close playback diagnostics" onClick={() => setInfoOpen(false)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                <Details values={{
                  Title: title,
                  ...(episode ? { Episode: episode } : {}),
                  Source: sourceLabel,
                  ...(stream?.quality ? { Quality: stream.quality } : {}),
                  ...(state.session ? { Session: String(state.session) } : {}),
                  State: state.state || "unknown",
                  Transport: state.transport || (stream ? "https-loopback" : "local-file"),
                  "Audio output": state.ao || "Unknown",
                  "Audio device": state.audio_device || "Automatic",
                  Buffered: formatClock(buffered),
                  Video: state.video || "Unknown",
                  "Video codec": state.video_codec || "Unknown",
                  "Pixel format": state.pixel_format || "Unknown",
                  "Color primaries": state.primaries || "Unknown",
                  "Transfer function": state.gamma || "Unknown",
                  "Color matrix": state.color_matrix || "Unknown",
                  Audio: state.audio_codec || state.audio || "Unknown",
                  "Audio channels": state.audio_channels ? String(state.audio_channels) : "Unknown",
                  "Audio sample rate": state.audio_rate ? state.audio_rate + " Hz" : "Unknown",
                  "Audio layout": state.audio_layout || "Unknown",
                  Acceleration: state.hw || "Unknown",
                  Bitrate: state.bitrate ? Math.round(state.bitrate / 1000) + " kb/s" : "Unknown",
                  Resolution: state.width && state.height ? state.width + " × " + state.height : "Unknown",
                  "Frame rate": String(state.fps ?? "Unknown"),
                  "Display FPS": String(state.display_fps ?? "Unknown"),
                  "Dropped frames": String(state.dropped ?? "Unknown"),
                }} />
              </div>
            </aside>
          ) : null}
          {visibility.cinematicPause ? (
            <div className="cinematic-pause" role="status" aria-live="polite">
              <div className="cinematic-pause-content">
                <p className="eyebrow">You're watching</p>
                {logo ? <img className="title-logo pause-logo" src={logo} alt={title} /> : <h2>{title}</h2>}
                {logo ? <h2 className="sr-only">{title}</h2> : null}
                {episode ? <p className="pause-episode">{episode}</p> : null}
                {sourceLabel ? <p className="pause-source">{sourceLabel}</p> : null}
                {overview ? <p className="pause-overview">{overview.slice(0, 240)}</p> : null}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
      {!state ? null : (
        <p className="player-live-status" role="status">
          {status}
        </p>
      )}
      {!state && !stream && !starting ? <p role="status">{status}</p> : null}
    </>
  );
}
