import React, { useEffect, useReducer, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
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
};

const icons = {
  pause: "M8 5v14M16 5v14",
  play: "M7 5v14l12-7z",
  stop: "M6 6l12 12M18 6L6 18",
  fullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  volume: "M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6",
  back: "M9 6l-6 6 6 6M3 12h13a5 5 0 0 1 5 5",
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
}: {
  stream?: PlayerStream;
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
  const [checking, check] = useState(false);
  const [failed, fail] = useState(false);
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
    const launchKey = stream.id + ":" + (stream.source ?? (local ? "local:" + local.id + ":" + (local.external ? "external" : "embedded") : "p2p:" + p2pHash + ":" + (stream.p2p?.fileIdx ?? "") + ":" + (stream.p2p?.fileHint ?? "")));
    if (streamLaunched.current === launchKey) return;
    streamLaunched.current = launchKey;
    fail(false);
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
    void invoke<boolean>("play_stream", {
      url: stream.source,
      start: stream.start ?? 0,
      external,
    }).catch(() => {
      fail(true);
      say("Unable to start the selected stream.");
      setStarting(undefined);
    });
  }, [stream?.id, stream?.source, stream?.local?.id, stream?.local?.external, stream?.p2p?.infoHash, stream?.p2p?.fileHint, stream?.p2p?.fileIdx, stream?.start, external]);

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
          if (pollMisses.current > 8) stopPeerSession();
        }
      }
      if (!next && action !== "status") say("Player closed.");
      else if (!next && stream && pollMisses.current > 8) {
        fail(true);
        say("Player did not start. Retry or cancel.");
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
      const root = rootRef.current;
      const open = root ? Array.from(root.querySelectorAll("details[open]")) : [];
      if (open.length) {
        for (const item of open) item.removeAttribute("open");
        dispatch({ type: "menu", open: false });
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
  }, [state, current, fullscreen]);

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

  function toggleMenus(event: React.SyntheticEvent<HTMLDetailsElement>) {
    const parent = event.currentTarget.parentElement;
    const open = Boolean(parent?.querySelector("details[open]"));
    dispatch({ type: "menu", open });
  }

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
          onRetry={
            playingError && !stream?.p2p
              ? () => {
                  fail(false);
                  void command("status");
                }
              : undefined
          }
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
          onKeyDown={noteActivity}
        >
          <div
            ref={controlsRef}
            className="player-chrome"
            aria-hidden={!visibility.controls}
          >
            <header className="player-top" aria-label="Playback actions">
              <button
                type="button"
                className="player-icon"
                aria-label="Stop"
                title="Stop"
                onClick={() => void command("stop")}
              >
                <Icon path={icons.back} />
                <span>Stop</span>
              </button>
              <button
                type="button"
                className="player-icon"
                aria-label="Toggle fullscreen"
                title="Toggle fullscreen"
                onClick={() => void command("fullscreen")}
              >
                <Icon path={icons.fullscreen} />
                <span>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</span>
              </button>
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
              <div className="player-meta">
                <h2>{title}</h2>
                <small>
                  {[episode, sourceLabel, stream?.quality]
                    .filter(Boolean)
                    .join(" · ") || (state.embedded ? "Movirune · X11" : "mpv")}
                </small>
              </div>
              <div className="timeline">
                <div className="timeline-track" aria-hidden="true">
                  <span
                    className="timeline-buffered"
                    style={{ width: bufferedPercent + "%" }}
                  />
                  <span
                    className="timeline-played"
                    style={{ width: progressPercent + "%" }}
                  />
                </div>
                {duration !== null ? (
                  <input
                    aria-label="Seek in seconds"
                    type="range"
                    min="0"
                    max={Math.floor(duration)}
                    value={seeking ?? Math.floor(position ?? 0)}
                    onPointerDown={() => dispatch({ type: "seeking", active: true })}
                    onPointerUp={() => dispatch({ type: "seeking", active: false })}
                    onInput={(e) => {
                      dispatch({ type: "activity" });
                      seek(+e.currentTarget.value);
                    }}
                    onChange={(e) => {
                      seek(undefined);
                      dispatch({ type: "seeking", active: false });
                      void command({ seek: +e.currentTarget.value });
                    }}
                  />
                ) : (
                  <span className="timeline-unknown" aria-hidden="true" />
                )}
                <div className="timeline-labels">
                  <span>
                    {formatClock(seeking ?? position)}
                    {seeking !== undefined ? <em> · seek preview</em> : null}
                  </span>
                  <span>
                    {state.buffering ? "Buffering" : state.paused ? "Paused" : "Playing"} ·{" "}
                    {formatClock(duration)}
                  </span>
                </div>
              </div>
              <div className="player-controls" role="group" aria-label="Playback controls">
                <button
                  type="button"
                  className="player-icon primary-control"
                  aria-label={state.paused ? "Play" : "Pause"}
                  title={state.paused ? "Play" : "Pause"}
                  onClick={() => void command("pause")}
                >
                  <Icon path={state.paused ? icons.play : icons.pause} />
                  <span>{state.paused ? "Play" : "Pause"}</span>
                </button>
                <button
                  type="button"
                  className="player-icon"
                  aria-label="Skip back 10 seconds"
                  title="Skip back 10 seconds"
                  onClick={() =>
                    void command({
                      seek: Math.max(0, Math.floor((position ?? 0) - 10)),
                    })
                  }
                >
                  <span aria-hidden="true">−10</span>
                </button>
                <button
                  type="button"
                  className="player-icon"
                  aria-label="Skip forward 10 seconds"
                  title="Skip forward 10 seconds"
                  onClick={() =>
                    void command({
                      seek: Math.floor(
                        Math.min((position ?? 0) + 10, duration ?? 0),
                      ),
                    })
                  }
                >
                  <span aria-hidden="true">+10</span>
                </button>
                <button
                  type="button"
                  className="player-icon"
                  aria-label={state.muted ? "Unmute" : "Mute"}
                  title={state.muted ? "Unmute" : "Mute"}
                  onClick={() => void command("mute")}
                >
                  <Icon path={icons.volume} />
                  <span>{state.muted ? "Unmute" : "Mute"}</span>
                </button>
                <label className="volume-control">
                  <span>Volume</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={Math.round(state.volume ?? 0)}
                    onChange={(e) => void command({ volume: +e.currentTarget.value })}
                  />
                </label>
              </div>
              <div className="menus player-menus">
                <details onToggle={toggleMenus}>
                  <summary>Picture</summary>
                  {["Original", "16:9", "4:3", "2.39:1"].map((label, aspect) => (
                    <button key={label} onClick={() => void command({ aspect })}>
                      {label}
                    </button>
                  ))}
                  <p>
                    Hardware decoding{" "}
                    <button onClick={() => void command({ hwdec: 0 })}>Hardware auto</button>
                    <button onClick={() => void command({ hwdec: 1 })}>Software decode</button>
                  </p>
                  <p className="player-note">Aspect override and decoder preference are applied by the native player.</p>
                </details>
                <details onToggle={toggleMenus}>
                  <summary>Captions</summary>
                  <button disabled={checking} onClick={() => void command("loadSubtitle")}>
                    Open SRT file
                  </button>
                  {subtitleError && <p role="alert">{subtitleError}</p>}
                  <p className="player-note">
                    Plain UTF-8 text only. Embedded track styles may override these settings.
                  </p>
                  <p>
                    Size{" "}
                    {[28, 38, 48, 58].map((fontSize) => (
                      <button key={fontSize} onClick={() => void command({ fontSize })}>
                        {fontSize}
                      </button>
                    ))}
                  </p>
                  <p>
                    Color{" "}
                    {["White", "Yellow", "Cyan"].map((name, subtitleColor) => (
                      <button key={name} onClick={() => void command({ subtitleColor })}>
                        {name}
                      </button>
                    ))}
                  </p>
                  <p>
                    Position{" "}
                    {[100, 90, 80, 70].map((subtitlePosition) => (
                      <button key={subtitlePosition} onClick={() => void command({ subtitlePosition })}>
                        {subtitlePosition}%
                      </button>
                    ))}
                  </p>
                </details>
                <details onToggle={toggleMenus}>
                  <summary>Speed · {state.speed ?? 1}×</summary>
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
                    1000 * ((audio ? state.audio_delay : state.subtitle_delay) ?? 0),
                  );
                  return (
                    <details key={kind} onToggle={toggleMenus}>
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
                              audio ? { audioTrack: t.id } : { subtitleTrack: t.id },
                            )
                          }
                        >
                          {[
                            t.language || "Track " + t.id,
                            t.title,
                            t.codec,
                            t.layout || (t.channels ? t.channels + " channels" : ""),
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
                            disabled={Math.abs(delay + delta) > (audio ? 10000 : 60000)}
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
                <details onToggle={toggleMenus}>
                  <summary>Playback information</summary>
                  <Details
                    values={{
                      Title: title,
                      ...(episode ? { Episode: episode } : {}),
                      Source: sourceLabel,
                      ...(stream?.quality ? { Quality: stream.quality } : {}),
                      ...(state.session ? { Session: String(state.session) } : {}),
                      State: state.state || "unknown",
                      Transport: state.transport || (stream ? "https-loopback" : "local-file"),
                      "Audio output": state.ao || "Unknown",
                      Buffered: formatClock(buffered),
                      Video: state.video || "Unknown",
                      "Video codec": state.video_codec || "Unknown",
                      "Pixel format": state.pixel_format || "Unknown",
                      "Color primaries": state.primaries || "Unknown",
                      "Transfer function": state.gamma || "Unknown",
                      "Color matrix": state.color_matrix || "Unknown",
                      Audio: state.audio || "Unknown",
                      "Audio channels": state.audio_channels ? String(state.audio_channels) : "Unknown",
                      "Audio sample rate": state.audio_rate ? state.audio_rate + " Hz" : "Unknown",
                      "Audio layout": state.audio_layout || "Unknown",
                      Acceleration: state.hw || "Unknown",
                      Resolution:
                        state.width && state.height
                          ? state.width + " × " + state.height
                          : "Unknown",
                      "Frame rate": String(state.fps ?? "Unknown"),
                      "Display FPS": String(state.display_fps ?? "Unknown"),
                      "Dropped frames": String(state.dropped ?? "Unknown"),
                    }}
                  />
                </details>
              </div>
            </div>
          </div>
          {visibility.cinematicPause ? (
            <div className="cinematic-pause" role="status" aria-live="polite">
              <div className="cinematic-pause-content">
                <p className="eyebrow">You're watching</p>
                {logo ? (
                  <img className="title-logo pause-logo" src={logo} alt={title} />
                ) : (
                  <h2>{title}</h2>
                )}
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
