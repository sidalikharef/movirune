import React, { useEffect, useReducer, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Details } from "@movirune/ui";
import { formatClock } from "./cinematic";
import { ViewingActivityRecorder } from "./activity";
import type { ActivityUpdate, ConnectCommand, ConnectPlayback } from "@movirune/api-client";
import type { ConnectBridge } from "./connect";
import { PlaybackLoading, type StorageFailureDetails } from "./PlaybackLoading";
import {
  bufferingIndicatorVisible,
  canSeek,
  derivedVisibilityPhase,
  loadingOverlayVisible,
  loadingPhase as uiLoadingPhase,
  nativeStateLabel as labelNativeState,
  seekIndicatorVisible,
  snapshotBelongsToSession,
  videoReady as isVideoReady,
} from "./playbackUi";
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
  chapters?: Array<{ title: string; time: number }>;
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
  bitrate?: number | null;
  audio_codec?: string | null;
  audio_device?: string | null;
  first_frame?: boolean;
  video_configured?: boolean;
  seekable?: boolean | null;
  cache_speed?: number | null;
  prepare_ms?: number | null;
  engine_init_ms?: number | null;
  surface_attach_ms?: number | null;
  loadfile_ms?: number | null;
  first_frame_ms?: number | null;
  error?: string | null;
  diagnostics?: string[];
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
  | { zoom: number }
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
type P2pPlayResponse = { sessionId: string; playerSession?: number; fileName: string; fileSize: number; mediaExt: string };
type P2pStatus = { sessionId: string; state: string; progress: number; downloadedBytes: number; uploadedBytes: number; totalBytes: number; downloadSpeed: number; uploadSpeed: number; peers: number; peersDiscovered?: number; peersQueued?: number; peersConnecting?: number; peersConnected?: number; peersTransferring?: number; timeConnectingMs?: number; cacheUsageBytes?: number; fileName: string; fileSize: number; mediaFormat?: string; mediaDurationSecs?: number | null; mediaBitrateBps?: number | null; containerRequiredBytes?: number; prefetchedBytes?: number; error: string | null };
export type PlayerStream = {
  id: string;
  local?: { id: string; start?: number; external?: boolean };
  p2p?: P2pStream;
  subtitle?: { url: string; label: string };
  subtitles?: Array<{ url: string; label: string }>;
  originalLanguage?: string;
  episodes?: Array<{ season: number; number: number; title: string; current?: boolean; still?: string; runtime?: number; date?: string; completed?: boolean; progress?: number }>;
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
    channelIndex?: number;
    channelCount?: number;
    channels?: Array<{ name: string; current?: boolean }>;
    onChannelUp?: () => void;
    onChannelDown?: () => void;
    onSelectChannel?: (index: number) => void;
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
  chapters: "M4 6h16M4 12h16M4 18h16M8 4v4M16 4v4M12 16v4",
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

function parseStorageFailure(error: unknown): StorageFailureDetails | null {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const marker = raw.indexOf("P2P_STORAGE|");
  if (marker < 0) return null;
  try {
    const parsed = JSON.parse(raw.slice(marker + "P2P_STORAGE|".length)) as Record<string, unknown>;
    const number = (key: string) => typeof parsed[key] === "number" && Number.isFinite(parsed[key] as number) ? parsed[key] as number : 0;
    const reason = typeof parsed.reason === "string" ? parsed.reason : "storage";
    return {
      reason,
      selectedBytes: number("selectedBytes"),
      requiredBytes: number("requiredBytes"),
      budgetBytes: number("budgetBytes"),
      availableBytes: number("availableBytes"),
      reserveBytes: number("reserveBytes") || undefined,
      maxBudgetBytes: number("maxBudgetBytes") || undefined,
      message: typeof parsed.message === "string" ? parsed.message.slice(0, 240) : undefined,
    };
  } catch {
    return { reason: "invalid", selectedBytes: 0, requiredBytes: 0, budgetBytes: 0, availableBytes: 0, message: "Storage validation failed." };
  }
}
function storageFailureMessage(failure: StorageFailureDetails): string {
  if (failure.reason === "disk") return "Not enough free disk space for this selected media file and the safety reserve.";
  if (failure.reason === "invalid-budget") return "The configured cache budget is outside the safe range. Choose a valid budget in Settings.";
  if (failure.reason === "invalid") return "Storage validation could not be completed.";
  return "Selected media exceeds the configured P2P cache budget.";
}

export function Library({
  onProgress,
  onActivity,
  stream,
  onPlayerActive,
  autoResumeId,
  onResumeHandled,
  profile,
  preferredAudio,
  preferredSubtitles,
  autoplay,
  onManageStorage,
  connectBridge,
  remoteControllers,
}: {
  stream?: PlayerStream;
  onManageStorage?: () => void;
  connectBridge?: { current: ConnectBridge };
  remoteControllers?: Array<{ id: string; device: string }>;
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
  onActivity?: (update: ActivityUpdate) => void;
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
  const [menu, setMenu] = useState<"audio" | "subtitles" | "settings" | "episodes" | "chapters" | null>(null);
  const [episodeSeason, setEpisodeSeason] = useState<number | undefined>(undefined);
  const [nextUpDismissed, setNextUpDismissed] = useState(false);
  const [launchDetail, setLaunchDetail] = useState("");
  const [launchStartedAt, setLaunchStartedAt] = useState<number | undefined>(undefined);
  const [autoNext, setAutoNext] = useState<{ seconds: number; next: () => void } | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const settingsKey = "movirune:player:" + (profile || "guest");
  const [settings, setSettings] = useState<{
    volume?: number; subFont?: number; subPos?: number; subColor?: number;
    subOutline?: number; subBackground?: number; aspectMode?: number; audioDevice?: string;
    hwdec?: "auto-safe" | "nvdec-copy" | "no";
    zoom?: number;
  }>(() => {
    const defaults = { subFont: 48, subPos: 100, subColor: 0, subOutline: 2, subBackground: 50, aspectMode: 0, hwdec: "auto-safe" as const, zoom: 100 };
    try { const raw = localStorage.getItem(settingsKey); return raw ? { ...defaults, ...JSON.parse(raw) } : defaults; } catch { return defaults; }
  });
  const [checking, check] = useState(false);
  const [failed, fail] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [storageFailure, setStorageFailure] = useState<StorageFailureDetails | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [launchStage, setLaunchStage] = useState<"resolving" | "connecting">("resolving");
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
  type TrackOverride = { audio?: number; subtitle?: number };
  const overrideKey = "movirune:player:overrides:" + (profile || "guest");
  function readOverrides(): Record<string, TrackOverride> {
    try {
      const parsed = JSON.parse(localStorage.getItem(overrideKey) || "{}");
      return parsed && typeof parsed === "object" ? parsed as Record<string, TrackOverride> : {};
    } catch { return {}; }
  }
  function saveOverride(id: string | undefined, patch: TrackOverride) {
    if (!id) return;
    try {
      const all = readOverrides();
      all[id] = { ...(all[id] ?? {}), ...patch };
      const keys = Object.keys(all);
      const bounded: Record<string, TrackOverride> = {};
      for (const key of keys.slice(-120)) bounded[key] = all[key];
      localStorage.setItem(overrideKey, JSON.stringify(bounded));
    } catch { /* optional storage */ }
  }
  useEffect(() => { setAutoNext(null); }, [stream?.id]);
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const labels: Record<string, string> = {
      source_validation: "Checking source and transport…",
      source_ready: "Source checked · preparing native player…",
      engine_init: "Initializing libmpv…",
      surface_attach: "Attaching the video surface…",
      loadfile: "Loading media…",
      waiting_first_frame: "Waiting for the first decoded frame…",
      first_frame: "First frame presented",
    };
    void listen<{ stage?: string; elapsedMs?: number; detail?: string; launchId?: number | null }>("movirune-player-stage", (event) => {
      if (disposed) return;
      const payload = event.payload;
      if (payload.launchId != null && payload.launchId !== launchTokenRef.current) return;
      const stage = typeof payload.stage === "string" ? payload.stage : "";
      const label = labels[stage] ?? (typeof payload.detail === "string" ? payload.detail : stage);
      if (!label) return;
      const elapsed = typeof payload.elapsedMs === "number" && Number.isFinite(payload.elapsedMs) ? " · " + Math.round(payload.elapsedMs) + " ms" : "";
      setLaunchDetail(label + elapsed);
      say(label + elapsed);
      remember("stage " + stage + elapsed);
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!autoNext) return;
    const timer = window.setTimeout(() => {
      if (autoNext.seconds <= 1) {
        const next = autoNext.next;
        setAutoNext(null);
        next();
      } else {
        setAutoNext({ ...autoNext, seconds: autoNext.seconds - 1 });
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoNext]);
  const stateRef = useRef<Playback | null>(null);
  const visibilityRef = useRef(visibility);
  const commandRef = useRef(command);
  commandRef.current = command;
  const requestSeekRef = useRef(requestSeek);
  requestSeekRef.current = requestSeek;
  const leaveToRef = useRef(leaveTo);
  leaveToRef.current = leaveTo;
  const streamRef = useRef(stream);
  streamRef.current = stream;
  const timerRef = useRef<number>();
  const rootRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const hadState = useRef(false);
  const failedRef = useRef(false);
  const errorRef = useRef("");
  const launchTokenRef = useRef(0);
  const launchTaskRef = useRef<Promise<void>>(Promise.resolve());
  const launchKeyRef = useRef<string>();
  const activeNativeSession = useRef<number>();
  const expectedSession = useRef<number>();
  const launchDeadline = useRef(0);
  const fallbackAttempt = useRef(false);
  const fallbackStart = useRef<number | undefined>(undefined);
  const hwdecOverride = useRef<"auto-safe" | "nvdec-copy" | "no" | undefined>(undefined);
  const lastKnownPosition = useRef<number | undefined>(undefined);
  const nativeStarted = useRef(false);
  const liveReconnectAttempt = useRef(0);
  const liveReconnectTimer = useRef<number>();
  const requestSeq = useRef(0);
  const appliedSeq = useRef(0);
  const lastNativeSnapshot = useRef<Playback | null>(null);
  const seekRequestSeq = useRef(0);
  const seekPending = useRef<{ target: number; acknowledged: boolean }>();
  const seekTimer = useRef<number>();
  const seekTarget = useRef<number>();
  const seekInFlight = useRef(false);
  const queuedSeek = useRef<number>();
  const diagnosticsLog = useRef<string[]>([]);
  const lastActivity = useRef(0);
  const activityRecorderRef = useRef<ViewingActivityRecorder | null>(null);
  const activityFlushRef = useRef<(completed?: boolean) => void>(() => undefined);
  const activityCallbackRef = useRef(onActivity);
  activityCallbackRef.current = onActivity;
  const playerActiveRef = useRef(onPlayerActive);
  playerActiveRef.current = onPlayerActive;
  useEffect(() => {
    if (!stream?.id || stream.live) {
      activityRecorderRef.current = null;
      activityFlushRef.current = () => undefined;
      return;
    }
    const recorder = new ViewingActivityRecorder(stream.id);
    let lastSentSeconds = -1;
    let lastSentCompleted = false;
    const flush = (completed = false) => {
      if (completed) recorder.markCompleted(true);
      const snapshot = recorder.build();
      if (!snapshot) return;
      if (snapshot.watchedSeconds === lastSentSeconds && snapshot.completed === lastSentCompleted) return;
      lastSentSeconds = snapshot.watchedSeconds;
      lastSentCompleted = snapshot.completed;
      activityCallbackRef.current?.(snapshot);
    };
    activityRecorderRef.current = recorder;
    activityFlushRef.current = flush;
    const timer = window.setInterval(() => {
      const current = stateRef.current;
      const active = Boolean(current && isVideoReady(current) && !current.paused && !current.buffering && !current.error && current.state !== "ended");
      if (current?.duration && current.duration > 0) recorder.setDuration(current.duration);
      recorder.tick(active, Date.now());
      flush(false);
    }, 5000);
    return () => {
      window.clearInterval(timer);
      recorder.tick(false);
      flush(false);
      if (activityRecorderRef.current === recorder) {
        activityRecorderRef.current = null;
        activityFlushRef.current = () => undefined;
      }
    };
  }, [stream?.id, stream?.live]);
  stateRef.current = state;
  visibilityRef.current = visibility;
  const videoReady = isVideoReady(state);
  const phase: PlaybackPhase = failed
    ? "error"
    : !state || !videoReady
      ? starting || stream || current
        ? "loading"
        : "idle"
      : derivedVisibilityPhase(state);

  useEffect(() => {
    const bridge = connectBridge?.current;
    if (!bridge) return;
    if (!stream) {
      bridge.snapshot = null;
      bridge.seekable = false;
      bridge.nextEpisode = false;
      bridge.previousEpisode = false;
      return;
    }
    const cleanText = (value: string | undefined, max: number) => (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, max);
    const finite = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
    const duration = finite(state?.duration);
    const position = Math.min(duration > 0 ? duration : 31536000, finite(state?.position ?? lastKnownPosition.current));
    const volume = Math.max(0, Math.min(1, (finite(state?.volume)) / 100));
    const tracks: Array<{ kind: "audio" | "sub"; id: number; label: string; selected: boolean }> = [];
    for (const track of state?.tracks ?? []) {
      if (track.kind !== "audio" && track.kind !== "sub") continue;
      if (!Number.isInteger(track.id) || track.id < 0 || track.id > 9999) continue;
      const label = cleanText([track.language, track.title].filter(Boolean).join(" · ") || (track.kind + " " + track.id), 80);
      if (!label) continue;
      tracks.push({ kind: track.kind, id: track.id, label, selected: Boolean(track.selected) });
    }
    const artwork = (value: string | undefined) => {
      const url = typeof value === "string" ? value.trim() : "";
      return url.length <= 240 && !url.includes("..") && /^https:\/\/image\.tmdb\.org\/t\/p\/[A-Za-z0-9/_.-]{1,180}$/.test(url) ? url : undefined;
    };
    const episodeMatch = /^S(\d{1,4})\s+E(\d{1,4})/.exec(stream.episode ?? "");
    const playbackState: ConnectPlayback["state"] = failed
      ? "error"
      : !state || !videoReady
        ? "loading"
        : state.state === "ended"
          ? "ended"
          : state.paused || state.state === "paused"
            ? "paused"
            : state.buffering || state.state === "buffering"
              ? "buffering"
              : "playing";
    const title = cleanText(stream.live ? stream.live.channelName : (stream.title ?? stream.name ?? (current ? items.find((item) => item.id === current)?.name : undefined) ?? "Playback"), 200);
    const subtitle = cleanText(stream.live ? [stream.live.programNow, stream.live.sourceName].filter(Boolean).join(" · ") : stream.episode, 160);
    const backdrop = artwork(stream.backdrop);
    const mediaType = stream.live ? "live" : stream.id.startsWith("tmdb:tv:") ? (stream.episode ? "episode" : "series") : "movie";
    bridge.snapshot = {
      item: cleanText(stream.id, 128) || "playback",
      mediaType,
      title: title || "Playback",
      ...(subtitle ? { subtitle } : {}),
      ...(episodeMatch ? { season: Math.min(10000, Number(episodeMatch[1])), episode: Math.min(10000, Number(episodeMatch[2])) } : {}),
      ...(backdrop ? { backdrop } : {}),
      state: playbackState,
      position: duration > 0 ? Math.min(position, duration) : position,
      duration: Math.min(duration, 31536000),
      volume,
      muted: Boolean(state?.muted),
      ...(tracks.some((track) => track.kind === "audio") ? { audioTracks: tracks.filter((track) => track.kind === "audio").map((track) => ({ id: track.id, label: track.label, ...(track.selected ? { selected: true } : {}) })) } : {}),
      ...(tracks.some((track) => track.kind === "sub") ? { subtitleTracks: tracks.filter((track) => track.kind === "sub").map((track) => ({ id: track.id, label: track.label, ...(track.selected ? { selected: true } : {}) })) } : {}),
    };
    bridge.seekable = Boolean(state && state.seekable !== false && duration > 0);
    bridge.nextEpisode = Boolean(stream.nextEpisode);
    bridge.previousEpisode = Boolean(stream.previousEpisode);
  }, [connectBridge, stream, state, current, items, failed, videoReady]);

  useEffect(() => {
    const bridge = connectBridge?.current;
    if (!bridge) return;
    const handler = async (command: ConnectCommand): Promise<{ status: "completed" | "failed"; error?: string }> => {
      const sample = stateRef.current;
      if (command.type !== "stop" && !sample) return { status: "failed", error: "no_player" };
      const streamValue = streamRef.current;
      try {
        switch (command.type) {
          case "pause":
            if (sample && !sample.paused) await commandRef.current("pause");
            break;
          case "resume":
          case "play":
            if (sample && sample.paused) await commandRef.current("pause");
            break;
          case "stop":
            await commandRef.current("stop");
            break;
          case "seek": {
            if (!sample || sample.seekable === false || !(typeof sample.duration === "number" && sample.duration > 0)) return { status: "failed", error: "not_seekable" };
            if (typeof command.position !== "number" || !Number.isFinite(command.position)) return { status: "failed", error: "invalid_position" };
            requestSeekRef.current(Math.max(0, Math.min(sample.duration, command.position)));
            break;
          }
          case "volume": {
            if (typeof command.volume !== "number" || !Number.isFinite(command.volume)) return { status: "failed", error: "invalid_volume" };
            await commandRef.current({ volume: Math.round(Math.max(0, Math.min(1, command.volume)) * 100) });
            break;
          }
          case "mute": {
            const target = Boolean(command.muted);
            if (Boolean(sample?.muted) !== target) await commandRef.current("mute");
            break;
          }
          case "next_episode":
            if (!streamValue?.nextEpisode) return { status: "failed", error: "no_next_episode" };
            leaveToRef.current(streamValue.nextEpisode, true);
            break;
          case "previous_episode":
            if (!streamValue?.previousEpisode) return { status: "failed", error: "no_previous_episode" };
            leaveToRef.current(streamValue.previousEpisode, true);
            break;
          case "audio_track": {
            if (typeof command.track !== "number" || !(sample?.tracks ?? []).some((track) => track.kind === "audio" && track.id === command.track)) return { status: "failed", error: "no_track" };
            saveOverride(streamValue?.id ?? current, { audio: command.track });
            await commandRef.current({ audioTrack: command.track });
            break;
          }
          case "subtitle_track": {
            if (typeof command.track !== "number") return { status: "failed", error: "no_track" };
            if (command.track !== 0 && !(sample?.tracks ?? []).some((track) => track.kind === "sub" && track.id === command.track)) return { status: "failed", error: "no_track" };
            saveOverride(streamValue?.id ?? current, { subtitle: command.track });
            await commandRef.current({ subtitleTrack: command.track });
            break;
          }
          default:
            return { status: "failed", error: "unsupported_command" };
        }
      } catch {
        return { status: "failed", error: "command_failed" };
      }
      return { status: "completed" };
    };
    bridge.handler = handler;
    return () => {
      if (bridge.handler === handler) bridge.handler = null;
    };
  }, [connectBridge, stream, current]);

  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);

  useEffect(() => {
    if (stream?.id) setCurrent(stream.id);
  }, [stream?.id]);

  useEffect(() => {
    fallbackAttempt.current = false;
    fallbackStart.current = undefined;
    hwdecOverride.current = undefined;
    lastKnownPosition.current = undefined;
    liveReconnectAttempt.current = 0;
    if (liveReconnectTimer.current !== undefined) {
      window.clearTimeout(liveReconnectTimer.current);
      liveReconnectTimer.current = undefined;
    }
  }, [stream?.id]);

  const p2pSession = useRef<string>();
  const keepPeersOnNextStart = useRef(false);
  failedRef.current = failed;
  errorRef.current = errorMessage;
  stateRef.current = state;

  function remember(label: string) {
    const stamp = new Date().toISOString().slice(11, 23);
    diagnosticsLog.current.push(stamp + " " + label);
    if (diagnosticsLog.current.length > 80) diagnosticsLog.current = diagnosticsLog.current.slice(-80);
  }
  type PlaybackFailure = { message: string; stage?: string; code?: string; recoverable?: boolean };
  function parsePlaybackFailure(error: unknown, fallback: string): PlaybackFailure {
    const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    const marker = raw.indexOf("PLAYER_ERROR|");
    if (marker >= 0) {
      try {
        const payload = JSON.parse(raw.slice(marker + "PLAYER_ERROR|".length)) as Record<string, unknown>;
        const message = typeof payload.message === "string" && payload.message.trim()
          ? payload.message
          : (fallback || "Playback could not start.");
        return {
          message: message.slice(0, 480),
          stage: typeof payload.stage === "string" ? payload.stage : undefined,
          code: typeof payload.code === "string" ? payload.code : undefined,
          recoverable: typeof payload.recoverable === "boolean" ? payload.recoverable : undefined,
        };
      } catch { /* fall through to plain error */ }
    }
    return {
      message: (raw || fallback).replace(/https?:\/\/\S+/gi, "[source]").replace(/\/\/[^/@\s]+@/g, "//").slice(0, 480),
    };
  }
  function errorText(error: unknown, fallback: string): string {
    return parsePlaybackFailure(error, fallback).message;
  }
  function stopPeerSession() {
    const id = p2pSession.current;
    p2pSession.current = undefined;
    if (id) void invoke("p2p_stop", { sessionId: id }).catch(() => {});
    else void invoke("p2p_stop_all").catch(() => {});
  }
  async function stopNative(session = activeNativeSession.current, keepPeers = false) {
    if (!keepPeers) stopPeerSession();
    if (session === undefined) return;
    try {
      await invoke("playback", { action: "stop", session });
    } catch { /* already released */ }
    if (activeNativeSession.current === session) activeNativeSession.current = undefined;
  }
  function clearSeek(clearTimer = true) {
    if (clearTimer && seekTimer.current !== undefined) {
      window.clearTimeout(seekTimer.current);
      seekTimer.current = undefined;
    }
    seekRequestSeq.current += 1;
    seekInFlight.current = false;
    queuedSeek.current = undefined;
    seekTarget.current = undefined;
    seekPending.current = undefined;
    seek(undefined);
  }
  function reconnectLive(reason: string): boolean {
    const streamValue = stream;
    const maxAttempts = streamValue?.live ? 3 : streamValue?.p2p ? 2 : 0;
    if (!streamValue || !maxAttempts || liveReconnectAttempt.current >= maxAttempts) return false;
    liveReconnectAttempt.current += 1;
    const attempt = liveReconnectAttempt.current;
    if (!streamValue.live && lastKnownPosition.current !== undefined) {
      fallbackStart.current = lastKnownPosition.current;
    }
    launchTokenRef.current += 1;
    const session = expectedSession.current ?? activeNativeSession.current;
    expectedSession.current = undefined;
    activeNativeSession.current = undefined;
    nativeStarted.current = false;
    fail(false);
    setErrorMessage("");
    set(null);
    stateRef.current = null;
    clearSeek();
    setStarting({ id: stream.id, name: stream.title ?? stream.name });
    setLaunchStage("resolving");
    say(`Connection lost · reconnecting ${attempt} of ${maxAttempts}…`);
    remember(`connection reconnect ${attempt}/${maxAttempts}: ${reason.replace(/https?:\/\/\S+/gi, "[source]").slice(0, 100)}`);
    if (streamValue.p2p) keepPeersOnNextStart.current = true;
    void (async () => {
      await stopNative(session, Boolean(streamValue.p2p));
      const delay = [1000, 2000, 4000][attempt - 1] ?? 4000;
      liveReconnectTimer.current = window.setTimeout(() => {
        liveReconnectTimer.current = undefined;
        if (stream?.id) setRetryNonce((value) => value + 1);
      }, delay);
    })();
    return true;
  }

  function completeNativeEnd() {
    if (stream?.live && reconnectLive("live stream ended")) return;
    activityFlushRef.current?.(true);
    expectedSession.current = undefined;
    activeNativeSession.current = undefined;
    stopPeerSession();
    if (stream?.nextEpisode && autoplay && !autoAdvanced.current) {
      autoAdvanced.current = true;
      const advance = stream.nextEpisode;
      const close = stream.close;
      setNextUpDismissed(true);
      setAutoNext({
        seconds: 8,
        next: () => {
          close();
          resetPlayback();
          window.setTimeout(() => advance(), 0);
        },
      });
    } else {
      resetPlayback();
      stream?.close();
      say("Playback ended.");
    }
  }
  function failPlayback(message: string, failure?: PlaybackFailure) {
    remember("failure: " + message.replace(/https?:\/\/\S+/gi, "[source]").slice(0, 160));
    const nonRecoverable = failure?.recoverable === false || Boolean(failure?.code && /uosc_init|libmpv_init|glarea_attach|loopback_prepare|loadfile_failed|invalid_source|storage|consent/i.test(failure.code));
    const currentHwdec = hwdecOverride.current ?? settings.hwdec ?? "auto-safe";
    const sourceFailure = /source|connect|timed out|not found|format is unsupported|unavailable or|network|resolve|http|stream ended|p2p|torrent|peer|metadata/i.test(message);
    if (
      !nonRecoverable &&
      !fallbackAttempt.current &&
      nativeStarted.current &&
      currentHwdec !== "no" &&
      Boolean(stream) &&
      !sourceFailure
    ) {
      fallbackAttempt.current = true;
      fallbackStart.current = lastKnownPosition.current;
      hwdecOverride.current = "no";
      remember("hardware decode/render fallback to software at " + Math.floor(lastKnownPosition.current ?? 0));
      launchTokenRef.current += 1;
      if (liveReconnectTimer.current !== undefined) {
        window.clearTimeout(liveReconnectTimer.current);
        liveReconnectTimer.current = undefined;
      }
      const session = expectedSession.current ?? activeNativeSession.current;
      expectedSession.current = undefined;
      activeNativeSession.current = undefined;
      fail(false);
      setErrorMessage("");
      set(null);
      stateRef.current = null;
      clearSeek();
      setStarting({ id: stream?.id ?? current ?? "retry", name: stream?.title ?? stream?.name ?? "Playback" });
      setLaunchStage("resolving");
      say("Hardware acceleration failed · retrying with software decoding…");
      if (stream?.p2p) keepPeersOnNextStart.current = true;
      void (async () => {
        await stopNative(session, Boolean(stream?.p2p));
        if (stream) setRetryNonce((value) => value + 1);
      })();
      return;
    }
    if (!nonRecoverable && reconnectLive(message)) return;
    const retainPeers = Boolean(stream?.p2p && !nonRecoverable && failure?.recoverable !== false);
    if (retainPeers) keepPeersOnNextStart.current = true;
    const session = expectedSession.current;
    expectedSession.current = undefined;
    activeNativeSession.current = undefined;
    if (session !== undefined) {
      void stopNative(session, retainPeers);
    } else if (!retainPeers) {
      stopPeerSession();
    }
    fail(true);
    setErrorMessage(message);
    say(message);
    setStarting(undefined);
    setLaunchStage("resolving");
    set(null);
    stateRef.current = null;
    seek(undefined);
    seekPending.current = undefined;
    if (seekTimer.current !== undefined) {
      window.clearTimeout(seekTimer.current);
      seekTimer.current = undefined;
    }
    seekTarget.current = undefined;
    setMenu(null);
    setInfoOpen(false);
  }
  function resetPlayback() {
    clearSeek();
    hadState.current = false;
    lastSave.current = undefined;
    set(null);
    stateRef.current = null;
    setStarting(undefined);
    setFullscreen(false);
    setLaunchStage("resolving");
    setCurrent(undefined);
    setP2pStatus(undefined);
    setMenu(null);
    setInfoOpen(false);
    setAutoNext(null);
    setNextUpDismissed(false);
    setLaunchDetail("");
    setLaunchStartedAt(undefined);
  }
  function applySnapshot(next: Playback, seq: number, fromSeek = false) {
    if (seq < appliedSeq.current) return false;
    const expected = expectedSession.current;
    if (expected === undefined) {
      remember("ignored snapshot before session was active");
      return false;
    }
    const ownership = snapshotBelongsToSession(expected, next);
    if (ownership === "stale") {
      remember("ignored stale native snapshot session=" + next.session);
      return false;
    }
    if (expected === undefined && next.session !== undefined && next.session !== 0) {
      expectedSession.current = next.session;
      activeNativeSession.current = next.session;
    }
    appliedSeq.current = seq;
    const previous = stateRef.current;
    stateRef.current = next;
    lastNativeSnapshot.current = next;
    set(next);
    hadState.current = true;
    if (!previous || previous.state !== next.state) {
      remember("native state " + (next.state ?? "unknown"));
    }
    if (!previous) setStarting(undefined);
    if (next.first_frame && !previous?.first_frame && typeof next.first_frame === "boolean") {
      remember("first video frame presented");
      setStarting(undefined);
    }
    if (seekPending.current) {
      if (next.state === "seeking") {
        seekPending.current.acknowledged = true;
      } else if (seekPending.current.acknowledged || fromSeek) {
        const target = seekPending.current.target;
        seekPending.current = undefined;
        seekTarget.current = undefined;
        seek(undefined);
        remember("seek confirmed target=" + target.toFixed(2));
      }
    }
    return true;
  }

  async function startEmbedded(streamValue: NonNullable<typeof stream>): Promise<void> {
    const token = ++launchTokenRef.current;
    const previousTask = launchTaskRef.current;
    await previousTask.catch(() => undefined);
    if (token !== launchTokenRef.current) return;
    const source = streamValue.source;
    const p2pHash = streamValue.p2p?.infoHash;
    const local = streamValue.local;
    const keepPeers = Boolean(p2pHash && keepPeersOnNextStart.current);
    keepPeersOnNextStart.current = false;
    await stopNative(undefined, keepPeers);
    if (token !== launchTokenRef.current) return;
    if (!source && !p2pHash && !local) return;
    const key = streamValue.id + ":" + retryNonce + ":" + (source ?? (local ? "local:" + local.id : "p2p:" + p2pHash));
    launchKeyRef.current = key;
    expectedSession.current = undefined;
    activeNativeSession.current = undefined;
    appliedSeq.current = 0;
    requestSeq.current = 0;
    seekRequestSeq.current += 1;
    clearSeek();
    hadState.current = false;
    lastSave.current = undefined;
    fail(false);
    setErrorMessage("");
    setStorageFailure(null);
    set(null);
    stateRef.current = null;
    setCurrent(streamValue.id);
    setP2pStatus(undefined);
    setStarting({ id: streamValue.id, name: streamValue.title ?? streamValue.name });
    setLaunchStage("resolving");
    setLaunchDetail(local ? "Checking local media…" : p2pHash ? "Checking P2P stream…" : "Checking source and transport…");
    setLaunchStartedAt(Date.now());
    say(local ? "Opening local media…" : p2pHash ? "Resolving torrent metadata · connecting to peers and waiting for media data…" : "Resolving source…");
    launchDeadline.current = Date.now() + (p2pHash ? 125000 : 25000);
    const startAt = fallbackStart.current !== undefined ? Math.max(0, Math.floor(fallbackStart.current)) : streamValue.start ?? 0;
    const hwdec = hwdecOverride.current ?? settings.hwdec ?? "auto-safe";
    nativeStarted.current = false;
    remember("launch transport=" + (p2pHash ? "p2p" : local ? "local" : "https") + " resume=" + startAt + " hwdec=" + hwdec);
    const cancelled = () => token !== launchTokenRef.current;
    const watchdog = window.setTimeout(() => {
      if (token !== launchTokenRef.current || expectedSession.current !== undefined) return;
      launchTokenRef.current += 1;
      void invoke("playback", { action: "stop" }).catch(() => undefined);
      void invoke("p2p_stop_all").catch(() => undefined);
      failPlayback(streamValue.p2p ? "Torrent metadata did not become available in time. Check the peer source or retry." : "The source did not start in time. Check the source or retry.");
    }, p2pHash ? 125000 : 25000);
    try {
      let session = 0;
      if (local) {
        session = await invoke<number>("play_local", {
          id: local.id,
          start: startAt,
          external: local.external ?? false,
          hwdec,
          launchId: token,
        });
        if (cancelled()) {
          if (session) await invoke("playback", { action: "stop", session }).catch(() => undefined);
          return;
        }
        activeNativeSession.current = session;
        expectedSession.current = session;
        nativeStarted.current = true;
        setLaunchStage("connecting");
        say("Connecting to local media…");
      } else if (p2pHash && streamValue.p2p) {
        const response = await invoke<P2pPlayResponse>("p2p_play", {
          request: {
            info_hash: p2pHash,
            name: streamValue.title,
            file_hint: streamValue.p2p.fileHint,
            file_index: streamValue.p2p.fileIdx,
            trackers: streamValue.p2p.trackers ?? [],
            opt_in: streamValue.p2p.optIn,
            start: startAt,
            external,
            hwdec,
            launch_id: token,
          },
        });
        if (cancelled()) {
          stopPeerSession();
          if (response.playerSession) {
            await invoke("playback", { action: "stop", session: response.playerSession }).catch(() => undefined);
          }
          return;
        }
        p2pSession.current = response.sessionId;
        session = response.playerSession ?? 0;
        activeNativeSession.current = session;
        expectedSession.current = session;
        nativeStarted.current = true;
        setLaunchStage("connecting");
        say("Torrent media bytes ready · starting native decoder…");
      } else {
        session = await invoke<number>("play_stream", {
          url: streamValue.source,
          start: startAt,
          external,
          hwdec,
          launchId: token,
        });
        if (cancelled()) {
          if (session) await invoke("playback", { action: "stop", session }).catch(() => undefined);
          return;
        }
        activeNativeSession.current = session;
        expectedSession.current = session;
        nativeStarted.current = true;
        setLaunchStage("connecting");
        say("Connecting to source…");
      }
      window.clearTimeout(watchdog);
      remember("native session started");
      if (session === 0) {
        setStarting(undefined);
      }
    } catch (error) {
      window.clearTimeout(watchdog);
      if (cancelled()) return;
      const failure = parsePlaybackFailure(error, "");
      const rawError = failure.message;
      if (p2pHash && failure.recoverable === false) {
        keepPeersOnNextStart.current = false;
        stopPeerSession();
      } else if (p2pHash) {
        keepPeersOnNextStart.current = true;
      }
      if (rawError.includes("P2P playback has not been enabled")) {
        setStorageFailure(null);
        failPlayback("P2P playback has not been enabled on this device. Enable it from Watch Now or Settings > Streaming.", { ...failure, recoverable: false });
      } else if (rawError.startsWith("P2P_CONSENT|")) {
        setStorageFailure(null);
        failPlayback("P2P playback has not been enabled on this device. Enable it from Watch Now or Settings > Streaming.", { ...failure, recoverable: false });
      } else if (parseStorageFailure(error)) {
        const storage = parseStorageFailure(error)!;
        setStorageFailure(storage);
        failPlayback(storageFailureMessage(storage), { ...failure, recoverable: false });
      } else {
        setStorageFailure(null);
        failPlayback(rawError || "Playback could not start. Retry or choose another source.", failure);
      }
    }
  }
  // The launch effect is defined below after local helpers; stream changes start one embedded session.
  useEffect(() => {
    if (!stream) {
      launchTokenRef.current += 1;
      return;
    }
    if (!isTauri()) return;
    expectedSession.current = undefined;
    const task = startEmbedded(stream);
    launchTaskRef.current = task.catch(() => undefined);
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
      launchTokenRef.current += 1;
      if (liveReconnectTimer.current !== undefined) window.clearTimeout(liveReconnectTimer.current);
      if (seekTimer.current !== undefined) window.clearTimeout(seekTimer.current);
      const session = activeNativeSession.current ?? expectedSession.current;
      if (session !== undefined) {
        void invoke("playback", { action: "stop", session }).catch(() => {});
      } else {
        void invoke("playback", { action: "stop" }).catch(() => {});
      }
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

  function videoReadyOf(sample: Playback | null | undefined): boolean {
    return isVideoReady(sample);
  }
  function saveProgress(sample: { position: number | null; duration: number | null; paused: boolean }, media: string | undefined, force = false) {
    if (!media || !sample.duration || sample.position === null) return;
    const progress = {
      position: Math.min(Math.floor(sample.duration), Math.floor(sample.position)),
      duration: Math.floor(sample.duration),
      completed:
        sample.position >= sample.duration - Math.min(2, sample.duration * 0.02),
    };
    const last = lastSave.current;
    const now = Date.now();
    if (
      !force &&
      last &&
      last.id === media &&
      last.paused === sample.paused &&
      !(progress.completed && !last.completed) &&
      !(last.position !== progress.position && (now - last.at >= 10000 || progress.completed))
    ) {
      return;
    }
    lastSave.current = {
      id: media,
      position: progress.position,
      paused: sample.paused,
      at: now,
      completed: progress.completed,
    };
    if (!stream || Boolean(stream.local)) {
      void invoke("local_media_progress", { id: media, ...progress }).catch(() => {
        lastSave.current = undefined;
        say("Local progress could not be saved.");
      });
    }
    const name =
      items.find((item) => item.id === media)?.name ??
      stream?.title ??
      stream?.name ??
      "Local video";
    onProgress?.(media, { name, ...progress });
    if (progress.completed) void refresh();
  }
  function requestSeek(target: number) {
    const sample = stateRef.current ?? lastNativeSnapshot.current;
    if (!sample) return;
    if (sample.seekable === false || sample.duration === null || sample.duration <= 0) {
      say("This source does not support seeking.");
      return;
    }
    const duration = sample.duration;
    if (!Number.isFinite(target) || duration <= 0 || !Number.isFinite(duration)) return;
    const clamped = Math.max(0, Math.min(duration, target));
    seek(clamped);
    seekTarget.current = clamped;
    if (seekInFlight.current) {
      queuedSeek.current = clamped;
      return;
    }
    sendSeek(clamped);
  }
  function sendSeek(value: number) {
    const session = expectedSession.current;
    const token = ++seekRequestSeq.current;
    seekInFlight.current = true;
    seekPending.current = { target: value, acknowledged: false };
    remember("seek request target=" + value.toFixed(2));
    const seq = ++requestSeq.current;
    void invoke<Playback | null>("playback", {
      action: { seek: Math.floor(value) },
      session,
    })
      .then((next) => {
        if (token !== seekRequestSeq.current) return;
        if (queuedSeek.current !== undefined) return;
        if (!next) return;
        const fastCompleted = next.state !== "seeking";
        if (fastCompleted) {
          seekPending.current = undefined;
          seekTarget.current = undefined;
          seek(undefined);
          remember("seek confirmed target=" + value.toFixed(2));
        }
        applySnapshot(next, seq, true);
      })
      .catch((error) => {
        if (token !== seekRequestSeq.current) return;
        queuedSeek.current = undefined;
        clearSeek();
        failPlayback(errorText(error, "Seeking failed. Retry the source."));
      })
      .finally(() => {
        if (token !== seekRequestSeq.current) return;
        seekInFlight.current = false;
        const queued = queuedSeek.current;
        queuedSeek.current = undefined;
        if (queued !== undefined && !failedRef.current) {
          sendSeek(queued);
        }
      });
  }
  async function command(action: Control, media = current) {
    if (action === "stop") {
      const previous = stateRef.current;
      if (previous && current) {
        saveProgress({ ...previous, position: lastKnownPosition.current ?? previous.position }, current, true);
      }
      launchTokenRef.current += 1;
      const session = expectedSession.current ?? activeNativeSession.current;
      expectedSession.current = undefined;
      activeNativeSession.current = undefined;
      clearSeek();
      if (session !== undefined) await stopNative(session);
      else {
        stopPeerSession();
        await invoke("playback", { action: "stop" }).catch(() => undefined);
      }
      fail(false);
      setErrorMessage("");
      resetPlayback();
      stream?.close();
      return;
    }
    if (typeof action === "object" && "seek" in action) {
      requestSeek(action.seek);
      return;
    }
    if (action === "status") {
      if (!isTauri() || failedRef.current) return;
      const session = expectedSession.current;
      if (session === undefined) return;
      const seq = ++requestSeq.current;
      try {
        const next = await invoke<Playback | null>("playback", { action: "status", session });
        if (next) {
          if (applySnapshot(next, seq)) saveProgress(next, media);
        }
      } catch (error) {
        failPlayback(errorText(error, "Playback failed. Retry or choose another source."));
      }
      return;
    }
    check(true);
    try {
      if (action === "loadSubtitle") subtitleMessage("");
      if (typeof action === "object" && "volume" in action) {
        const nextSettings = { ...settings, volume: action.volume };
        setSettings(nextSettings);
        try { localStorage.setItem(settingsKey, JSON.stringify(nextSettings)); } catch { /* storage full */ }
      }
      const session = expectedSession.current;
      const seq = ++requestSeq.current;
      const next = await invoke<Playback | null>("playback", { action, session });
      if (action === "fullscreen" && next) setFullscreen((value) => !value);
      if (next) {
        const applied = applySnapshot(next, seq);
        if (applied) {
          if (!hadState.current) {
            requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }));
          }
          saveProgress(next, media);
        }
      }
    } catch (error) {
      if (action === "loadSubtitle") {
        subtitleMessage("Choose a plain UTF-8 SRT under 1 MiB. Up to four files per session.");
        return;
      }
      failPlayback(errorText(error, "The player could not complete that action. Retry or stop playback."));
    } finally {
      check(false);
    }
  }

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisten: Array<() => void> = [];
    const stop = () => {
      void (async () => {
        const previous = stateRef.current;
        if (previous && current) {
          saveProgress({ ...previous, position: lastKnownPosition.current ?? previous.position }, current, true);
        }
        launchTokenRef.current += 1;
        const session = expectedSession.current ?? activeNativeSession.current;
        expectedSession.current = undefined;
        activeNativeSession.current = undefined;
        clearSeek();
        await stopNative(session);
        fail(false);
        setErrorMessage("");
        resetPlayback();
        stream?.close();
      })();
    };
    void listen("movirune-quit-requested", () => { if (!disposed) stop(); }).then((d) => { if (disposed) d(); else unlisten.push(d); }).catch(() => undefined);
    return () => { disposed = true; for (const d of unlisten) d(); };
  }, [current]);

  useEffect(() => {
    if (!isTauri()) return;
    const episode = stream?.episode;
    const now = Date.now();
    const allEpisodes = (stream?.episodes ?? []).map((item) => {
      const date = item.date || "";
      const released = !date || !Number.isFinite(Date.parse(date)) || Date.parse(date) <= now;
      const upcoming = Boolean(date) && Number.isFinite(Date.parse(date)) && Date.parse(date) > now;
      return {
        season: item.season,
        number: item.number,
        title: item.title,
        current: Boolean(item.current),
        thumbnail: item.still || "",
        runtime: item.runtime || 0,
        date,
        released,
        upcoming,
        watched: Boolean(item.completed),
        progress: typeof item.progress === "number" ? item.progress : 0,
        sourceState: "unknown" as "unknown" | "available" | "unavailable",
      };
    });
    const episodes = allEpisodes.filter((item, _index, list) => {
      if (item.released || item.current) return true;
      const upcoming = list.filter((candidate) => candidate.upcoming && !candidate.current);
      return upcoming[0] === item;
    });
    const info = {
      title: stream?.live ? stream.live.channelName : stream?.title ?? stream?.name ?? (current ? items.find((item) => item.id === current)?.name : undefined) ?? "Playing",
      subtitle: stream?.live
        ? [stream.live.programNow, stream.live.sourceName].filter(Boolean).join(" · ")
        : episode ?? "",
      episodes,
      canPreviousEpisode: Boolean(stream?.previousEpisode),
      canNextEpisode: Boolean(stream?.nextEpisode),
      canChangeSource: Boolean(stream?.changeSource),
      live: Boolean(stream?.live),
      programNow: stream?.live?.programNow ?? "",
      programNext: stream?.live?.programNext ?? "",
      channelIndex: stream?.live?.channelIndex ?? 0,
      channelCount: stream?.live?.channelCount ?? 0,
      liveChannels: (stream?.live?.channels ?? []).map((channel, index) => ({ index, name: channel.name, current: Boolean(channel.current) })),
      remoteSubtitles: (stream?.subtitles ?? (stream?.subtitle ? [stream.subtitle] : [])).map((subtitle) => ({ label: subtitle.label })),
      liveStatus: "",
    };
    void invoke("player_ui_info", { info }).catch(() => undefined);
  }, [stream?.id, stream?.title, stream?.episode, stream?.episodes, stream?.subtitles, stream?.subtitle, stream?.live?.channelName, stream?.live?.programNow, stream?.live?.programNext, stream?.live?.channels, current, items]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<string>("movirune-player-command", (event) => {
      if (disposed) return;
      const commandName = event.payload;
      if (commandName === "close") {
        void command("stop");
      } else if (commandName === "ended") {
        completeNativeEnd();
      } else if (commandName.startsWith("failed:")) {
        failPlayback(commandName.slice("failed:".length) || "Playback failed. Retry or choose another source.");
      } else if (commandName === "changeSource") {
        const sample = lastNativeSnapshot.current ?? stateRef.current;
        if (sample) saveProgress({ ...sample, position: lastKnownPosition.current ?? sample.position }, current, true);
        leaveTo(stream?.live ? stream.close : stream?.changeSource ?? stream?.close, !stream?.live);
      } else if (commandName === "quality") {
        const details = [
          stream?.quality ? `Source: ${stream.quality}` : null,
          state?.width && state?.height ? `Decoded: ${state.width}×${state.height}` : null,
          state?.video_codec ? `Codec: ${state.video_codec}` : null,
          state?.fps ? `FPS: ${state.fps.toFixed ? state.fps.toFixed(3) : state.fps}` : null,
        ].filter(Boolean).join(" · ");
        say(details ? `${details}. Use Change source to switch available sources; picture modes only scale.` : "Actual decoded quality is unavailable. Use Change source to switch available sources; picture modes only scale.");
      } else if (commandName === "prevEpisode") {
        leaveTo(stream?.previousEpisode, true);
      } else if (commandName === "nextEpisode") {
        leaveTo(stream?.nextEpisode, true);
      } else if (commandName === "prevChannel") {
        stream?.live?.onChannelUp?.();
      } else if (commandName === "nextChannel") {
        stream?.live?.onChannelDown?.();
      } else if (commandName === "loadSubtitle") {
        void command("loadSubtitle");
      } else if (commandName === "syncProgress") {
        const sample = lastNativeSnapshot.current ?? stateRef.current;
        if (sample) saveProgress({ ...sample, position: lastKnownPosition.current ?? sample.position }, current, true);
        say("Progress synchronized.");
      } else if (commandName.startsWith("channel:")) {
        const index = Number(commandName.slice("channel:".length));
        if (Number.isInteger(index)) stream?.live?.onSelectChannel?.(index);
      } else if (commandName.startsWith("remoteSubtitle:")) {
        const index = Number(commandName.slice("remoteSubtitle:".length));
        const subtitles = stream?.subtitles ?? (stream?.subtitle ? [stream.subtitle] : []);
        const chosen = Number.isInteger(index) ? subtitles[index] : undefined;
        if (chosen) {
          void invoke<Playback | null>("load_subtitle_url", { url: chosen.url })
            .then(() => subtitleMessage((chosen.label || "Remote subtitle") + " loaded."))
            .catch(() => subtitleMessage("The remote subtitle could not be loaded. Check the source or choose another subtitle file."));
        }
      } else if (commandName.startsWith("picture:")) {
        const mode = Number(commandName.slice("picture:".length));
        if ([0, 1, 2].includes(mode)) {
          setSettings((current) => {
            const next = { ...current, aspectMode: mode };
            try { localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* storage full */ }
            return next;
          });
        }
      } else if (commandName.startsWith("zoom:")) {
        const zoom = Number(commandName.slice("zoom:".length));
        if (Number.isFinite(zoom)) {
          const clamped = Math.max(100, Math.min(300, Math.round(zoom)));
          setSettings((current) => {
            const next = { ...current, zoom: clamped };
            try { localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* storage full */ }
            return next;
          });
        }
      } else if (commandName.startsWith("hwdec:")) {
        const value = commandName.slice("hwdec:".length);
        const preference = value === "2" ? "nvdec-copy" : value === "1" ? "no" : "auto-safe";
        setSettings((current) => {
          const next = { ...current, hwdec: preference as "auto-safe" | "nvdec-copy" | "no" };
          try { localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* storage full */ }
          return next;
        });
      } else if (commandName.startsWith("episode:")) {
        const index = Number(commandName.slice("episode:".length));
        const selected = stream?.episodes?.[index];
        if (selected) leaveTo(() => stream?.onSelectEpisode?.(selected.season, selected.number), true);
      }
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [stream?.id, stream?.episodes, current]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ position?: number; duration?: number; paused?: boolean }>("movirune-player-progress", (event) => {
      if (disposed) return;
      const payload = event.payload;
      if (typeof payload.position !== "number" || !Number.isFinite(payload.position)) return;
      lastKnownPosition.current = payload.position;
      const media = current;
      if (!media) return;
      saveProgress(
        {
          position: payload.position,
          duration: typeof payload.duration === "number" ? payload.duration : stateRef.current?.duration ?? null,
          paused: Boolean(payload.paused),
        },
        media,
      );
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [current, stream?.id]);

  useEffect(() => {
    if (!isTauri() || failed) return;
    if (!stream && !current) return;
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      if (cancelled) return;
      const session = expectedSession.current;
      if (session === undefined) {
        timer = window.setTimeout(() => void tick(), 250);
        return;
      }
      const seq = ++requestSeq.current;
      try {
        const next = await invoke<Playback | null>("playback", { action: "status", session });
        if (cancelled) return;
        if (seq >= appliedSeq.current) {
          if (next) {
            if (applySnapshot(next, seq)) {
              setStarting(undefined);
              fail(false);
              saveProgress(next, current);
            }
          } else if (expectedSession.current !== undefined) {
            if (!hadState.current) {
              if (Date.now() > launchDeadline.current) {
                failPlayback("The source did not start in time. Check the source or retry.");
                return;
              }
            } else {
              completeNativeEnd();
              return;
            }
          }
        }
      } catch (error) {
        if (cancelled) return;
        failPlayback(errorText(error, "Playback failed. Retry or choose another source."));
        return;
      }
      if (!cancelled) {
        const sample = stateRef.current;
        const delay = !videoReadyOf(sample)
          ? 120
          : sample?.state === "paused" || sample?.paused
            ? 1800
            : 800;
        timer = window.setTimeout(() => void tick(), delay);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [stream?.id, failed, retryNonce, current]);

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
    const token = ++launchTokenRef.current;
    expectedSession.current = undefined;
    const previousTask = launchTaskRef.current;
    const task = (async () => {
      await previousTask.catch(() => undefined);
      if (token !== launchTokenRef.current) return;
      await stopNative();
      if (token !== launchTokenRef.current) return;
      expectedSession.current = undefined;
      activeNativeSession.current = undefined;
      appliedSeq.current = 0;
      requestSeq.current = 0;
      seekRequestSeq.current += 1;
      clearSeek();
      hadState.current = false;
      lastSave.current = undefined;
      fail(false);
      setErrorMessage("");
      setStorageFailure(null);
      set(null);
      stateRef.current = null;
      setCurrent(entry.id);
      setStarting({ id: entry.id, name: entry.name });
      setLaunchStage("resolving");
      say("Resolving local source…");
      launchDeadline.current = Date.now() + 25000;
      remember("launch transport=local resume=" + (entry.completed ? 0 : entry.position));
      try {
        const start = fallbackStart.current !== undefined ? Math.max(0, Math.floor(fallbackStart.current)) : (entry.completed ? 0 : entry.position);
        const hwdec = hwdecOverride.current ?? settings.hwdec ?? "auto-safe";
        lastKnownPosition.current = undefined;
        nativeStarted.current = false;
        const session = await invoke<number>("play_local", { id: entry.id, start, external, hwdec });
        if (token !== launchTokenRef.current) {
          if (session) await invoke("playback", { action: "stop", session }).catch(() => undefined);
          return;
        }
        activeNativeSession.current = session;
        expectedSession.current = session;
        nativeStarted.current = true;
        setLaunchStage("connecting");
        say("Connecting to local media…");
      } catch (error) {
        if (token !== launchTokenRef.current) return;
        const storage = parseStorageFailure(error);
        if (storage) {
          setStorageFailure(storage);
          failPlayback(storageFailureMessage(storage));
        } else {
          failPlayback(errorText(error, "Unable to play this local file."));
        }
      } finally {
        if (token === launchTokenRef.current) {
          setStarting(undefined);
          playing(false);
        }
      }
    })();
    launchTaskRef.current = task.catch(() => undefined);
    await task;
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
    setEpisodeSeason(undefined);
    settingsApplied.current = false;
    preferencesApplied.current = false;
    autoAdvanced.current = false;
  }, [stream?.id]);
  const settingsApplied = useRef(false);
  const preferencesApplied = useRef(false);
  const autoAdvanced = useRef(false);
  async function retryPlayback() {
    clearSeek();
    fail(false);
    setErrorMessage("");
    setStorageFailure(null);
    fallbackAttempt.current = false;
    fallbackStart.current = undefined;
    hwdecOverride.current = undefined;
    if (stream) {
      setRetryNonce((value) => value + 1);
    } else if (current) {
      const entry = items.find((item) => item.id === current);
      if (entry) await play(entry);
    }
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
    if (settings.zoom !== undefined && settings.zoom !== 100) actions.push({ zoom: Math.max(100, Math.min(300, Math.round(settings.zoom))) });
    if (actions.length) void (async () => { for (const action of actions) await invoke("playback", { action, session: expectedSession.current }).catch(() => undefined); })();
  }
  useEffect(() => {
    if (!state || !videoReady || settingsApplied.current) return;
    settingsApplied.current = true;
    applyAppearance();
    if (settings.volume !== undefined && Math.abs((state.volume ?? 0) - settings.volume) > 1) void command({ volume: settings.volume });
  }, [state]);
  useEffect(() => {
    if (!state || !videoReady || preferencesApplied.current || !state.tracks?.length) return;
    preferencesApplied.current = true;
    const audio = state.tracks.filter((track) => track.kind === "audio");
    const subtitles = state.tracks.filter((track) => track.kind === "sub");
    const override = readOverrides()[stream?.id ?? current ?? ""];
    if (override?.audio !== undefined) {
      const match = audio.find((track) => track.id === override.audio);
      if (match && !match.selected) void command({ audioTrack: match.id });
    } else if (preferredAudio && !audio.some((track) => track.selected)) {
      const key = preferredAudio.toLowerCase();
      const match = audio.find((track) => track.language.toLowerCase() === key || track.language.toLowerCase().split("-")[0] === key);
      if (match) void command({ audioTrack: match.id });
    }
    if (override?.subtitle !== undefined) {
      if (override.subtitle === 0) {
        if (subtitles.some((track) => track.selected)) void command({ subtitleTrack: 0 });
      } else {
        const match = subtitles.find((track) => track.id === override.subtitle);
        if (match && !match.selected) void command({ subtitleTrack: match.id });
      }
    } else if (preferredSubtitles) {
      const key = preferredSubtitles.toLowerCase();
      if (key === "off" || key === "none") { if (subtitles.some((track) => track.selected)) void command({ subtitleTrack: 0 }); }
      else if (!subtitles.some((track) => track.selected)) {
        const match = subtitles.find((track) => track.language.toLowerCase() === key || track.language.toLowerCase().split("-")[0] === key);
        if (match) void command({ subtitleTrack: match.id });
      }
    }
  }, [state]);
  function leaveTo(callback?: () => void, keepFullscreen = false) {
    const stop = () => {
      if (keepFullscreen) { void invoke("player_prepare_transition").catch(() => undefined); }
      void command("stop").finally(() => callback?.());
    };
    stop();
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
        (p2pStatus.peersConnected ?? p2pStatus.peers) + " connected",
        (p2pStatus.peersQueued ?? 0) + " queued",
        (p2pStatus.peersConnecting ?? 0) + " connecting",
        (p2pStatus.peersDiscovered ?? p2pStatus.peers) + " discovered",
        (p2pStatus.peersTransferring ?? 0) + " transferring",
        p2pStatus.timeConnectingMs ? Math.round(p2pStatus.timeConnectingMs / 1000) + "s connecting" : "",
        p2pStatus.cacheUsageBytes ? (p2pStatus.cacheUsageBytes / (1 << 20)).toFixed(1) + " MiB cache" : "",
        p2pStatus.downloadSpeed >= 0.005 ? p2pStatus.downloadSpeed.toFixed(2) + " MiB/s" : "",
        p2pStatus.state === "failed" && p2pStatus.error ? p2pStatus.error : "",
      ].filter(Boolean).join(" · ")
    : "";
  const sourceLabel = stream?.p2p
    ? "BitTorrent P2P" + (p2pDetail ? " · " + p2pDetail : "")
    : stream?.local
      ? "Local media"
      : stream?.provider ??
        (stream
          ? "HTTPS stream"
          : state?.embedded
            ? "Movirune · native surface"
            : "External player");
  const overview = stream?.overview;
  const backdrop = stream?.backdrop;
  const logo = stream?.logo;
  const playingError = failed;
  const hasTarget = Boolean(stream || current);
  const loadingLocal = !hasTarget && Boolean(starting);
  const loadingStream = hasTarget && !state;
  const showLoadingOverlay = loadingOverlayVisible(state, hasTarget, Boolean(starting), playingError);
  const duration = state?.duration ?? null;
  const position = state?.position ?? null;
  const displayPosition = seeking ?? position;
  const buffered = state?.buffered ?? null;
  const seekable = canSeek(state);
  const nativePhase = state?.state ?? "";
  const loadingPhase = uiLoadingPhase({
    failed: playingError,
    nativeState: nativePhase,
    hasSnapshot: Boolean(state),
    launchStage,
  });
  const progressPercent =
    duration && duration > 0 && displayPosition !== null
      ? Math.max(0, Math.min(100, (displayPosition / duration) * 100))
      : 0;
  const bufferedPercent =
    duration && duration > 0 && buffered !== null && displayPosition !== null
      ? Math.max(0, Math.min(100, (Math.max(displayPosition, buffered) / duration) * 100))
      : progressPercent;
  const nativeStateLabel = labelNativeState(state);
  const loadingProgress =
    duration && duration > 0 && buffered !== null && buffered >= 0
      ? Math.max(0, Math.min(1, buffered / duration))
      : p2pStatus && Number.isFinite(p2pStatus.progress) && p2pStatus.progress > 0 && p2pStatus.progress <= 1
        ? p2pStatus.progress
        : undefined;
  const showBufferingChip = bufferingIndicatorVisible(state);
  const showSeekingChip = seekIndicatorVisible(state, seeking !== undefined);
  function diagnosticsReport() {
    const sample = stateRef.current;
    return {
      source: stream?.p2p ? "p2p" : stream?.local ? "local" : stream ? "https" : "local-library",
      transport: sample?.transport ?? null,
      session: sample?.session ?? null,
      expectedSession: expectedSession.current ?? null,
      nativeState: sample?.state ?? "unavailable",
      firstFrame: sample?.first_frame ?? null,
      videoConfigured: sample?.video_configured ?? null,
      paused: sample?.paused ?? null,
      buffering: sample?.buffering ?? null,
      seekable: sample?.seekable ?? null,
      position: sample?.position ?? null,
      duration: sample?.duration ?? null,
      buffered: sample?.buffered ?? null,
      cacheSpeed: sample?.cache_speed ?? null,
      startup: {
        prepareMs: sample?.prepare_ms ?? null,
        engineInitMs: sample?.engine_init_ms ?? null,
        surfaceAttachMs: sample?.surface_attach_ms ?? null,
        loadfileMs: sample?.loadfile_ms ?? null,
        firstFrameMs: sample?.first_frame_ms ?? null,
      },
      error: errorRef.current || sample?.error || null,
      storageFailure,
      p2p: p2pStatus ? { state: p2pStatus.state, peers: p2pStatus.peers, peersDiscovered: p2pStatus.peersDiscovered, peersQueued: p2pStatus.peersQueued, peersConnecting: p2pStatus.peersConnecting, peersConnected: p2pStatus.peersConnected, peersTransferring: p2pStatus.peersTransferring, timeConnectingMs: p2pStatus.timeConnectingMs, cacheUsageBytes: p2pStatus.cacheUsageBytes, speed: p2pStatus.downloadSpeed, uploadedBytes: p2pStatus.uploadedBytes, downloadedBytes: p2pStatus.downloadedBytes, fileSize: p2pStatus.fileSize, mediaFormat: p2pStatus.mediaFormat, mediaDurationSecs: p2pStatus.mediaDurationSecs, mediaBitrateBps: p2pStatus.mediaBitrateBps, containerRequiredBytes: p2pStatus.containerRequiredBytes, prefetchedBytes: p2pStatus.prefetchedBytes, error: p2pStatus.error } : null,
      nativeDiagnostics: sample?.diagnostics ?? [],
      frontendDiagnostics: diagnosticsLog.current.slice(-40),
    };
  }

  if (showLoadingOverlay || playingError || loadingLocal || loadingStream) {
    return (
      <>
        <PlaybackLoading
          title={stream?.title ?? stream?.name ?? starting?.name ?? title}
          episode={episode}
          source={sourceLabel}
          backdrop={backdrop}
          logo={logo}
          overview={overview}
          phase={loadingPhase}
          detail={playingError ? errorMessage || "Playback failed." : launchDetail || status}
          startedAt={playingError ? undefined : launchStartedAt}
          progress={playingError ? undefined : loadingProgress}
          diagnostics={JSON.stringify(diagnosticsReport(), null, 2)}
          onCancel={() => {
            fail(false);
            setErrorMessage("");
            setStarting(undefined);
            void command("stop");
          }}
          onRetry={playingError ? () => void retryPlayback() : undefined}
          onChangeSource={
            playingError && stream
              ? () => { const sample = lastNativeSnapshot.current ?? stateRef.current; if (sample) saveProgress({ ...sample, position: lastKnownPosition.current ?? sample.position }, current, true); leaveTo(stream.changeSource ?? stream.close); }
              : undefined
          }
          onCopyDiagnostics={() => {
            void navigator.clipboard?.writeText(JSON.stringify({ ...diagnosticsReport(), storageFailure }, null, 2)).catch(() => undefined);
          }}
          storageFailure={storageFailure}
          onManageStorage={onManageStorage}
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
          onPointerDown={(event) => {
            noteActivity();
            const target = event.target instanceof Element ? event.target : null;
            if (menu && target && !target.closest(".player-popover") && !target.closest("[aria-haspopup='dialog']")) {
              setMenu(null);
            }
          }}
          onDoubleClick={(event) => {
            if (event.target instanceof Element && event.target.closest("button,input,select,label,a,[role=dialog],.player-popover")) return;
            toggleFullscreen();
          }}
          onKeyDown={noteActivity}
        >
          {showBufferingChip || showSeekingChip ? (
            <div className="player-buffer-chip" role="status">
              <span className="mv-spinner" aria-hidden="true" />
              {showSeekingChip && !showBufferingChip ? "Seeking…" : "Buffering…"}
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
                  <span className="player-eyebrow">{episode ? "Now playing" : "Playing"}</span>
                  <strong>{title}</strong>
                  {episode ? <small>{episode}</small> : null}
                </div>
              </div>
              <div className="player-top-right">
                {remoteControllers && remoteControllers.length > 0 ? (
                  <span className="player-remote-chip" role="status" aria-live="polite" title="An authorized remote controller is connected to this playback">
                    Remote · {remoteControllers.map((controller) => controller.device).join(", ")}
                  </span>
                ) : null}
                <span className="player-state-chip">
                  {fullscreen ? "Fullscreen" : "Windowed"} · {nativeStateLabel}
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
                  {formatClock(displayPosition)}
                </span>
                <div className="timeline">
                  <div className="timeline-track" aria-hidden="true">
                    <span className="timeline-buffered" style={{ width: bufferedPercent + "%" }} />
                    <span className="timeline-played" style={{ width: progressPercent + "%" }} />
                  </div>
                  {seekable ? (
                    <input
                      aria-label="Seek in seconds"
                      type="range"
                      min="0"
                      max={Math.floor(duration ?? 0)}
                      value={Math.max(0, Math.min(Math.floor(duration ?? 0), Math.floor(displayPosition ?? 0)))}
                      onPointerDown={() => dispatch({ type: "seeking", active: true })}
                      onPointerUp={() => dispatch({ type: "seeking", active: false })}
                      onInput={(event) => {
                        dispatch({ type: "activity" });
                        seek(+event.currentTarget.value);
                      }}
                      onChange={(event) => {
                        const target = +event.currentTarget.value;
                        dispatch({ type: "seeking", active: false });
                        requestSeek(target);
                      }}
                    />
                  ) : (
                    <span className="timeline-unknown" role="presentation" title={state.seekable === false ? "This source does not support seeking." : "Duration is unavailable for this source."} />
                  )}
                </div>
                <span className="player-time right" aria-label="Remaining time">
                  {duration !== null && displayPosition !== null
                    ? "-" + formatClock(Math.max(0, duration - displayPosition))
                    : "–"}
                </span>
              </div>
              <div className="player-status-row">
                <span>
                  {nativeStateLabel}
                  {!seekable && duration === null ? " · duration unavailable" : ""}
                  {state.seekable === false ? " · seeking unavailable" : ""}
                </span>
                <span>
                  {formatClock(displayPosition)} / {formatClock(duration)}
                </span>
              </div>
              <div className="player-control-bar">
                <div className="player-controls left" role="group" aria-label="Transport controls">
                  {stream?.previousEpisode ? (
                    <button type="button" className="player-icon" aria-label="Previous episode" title="Previous episode" onClick={() => leaveTo(stream.previousEpisode, true)}>
                      <Icon path={icons.prev} />
                    </button>
                  ) : null}
                  <button type="button" className="player-icon" disabled={!seekable} aria-label="Skip back 10 seconds" title={seekable ? "Skip back 10 seconds" : "This source does not support seeking"} onClick={() => requestSeek(Math.max(0, Math.floor((displayPosition ?? 0) - 10)))}>
                    <Icon path={icons.back10} />
                  </button>
                  <button type="button" className="player-icon primary-control" aria-label={state.paused ? "Play" : "Pause"} title={state.paused ? "Play (Space)" : "Pause (Space)"} onClick={() => void command("pause")}>
                    <Icon path={state.paused ? icons.play : icons.pause} />
                  </button>
                  <button type="button" className="player-icon" disabled={!seekable} aria-label="Skip forward 10 seconds" title={seekable ? "Skip forward 10 seconds" : "This source does not support seeking"} onClick={() => requestSeek(Math.min(duration ?? (displayPosition ?? 0) + 10, (displayPosition ?? 0) + 10))}>
                    <Icon path={icons.forward10} />
                  </button>
                  {stream?.nextEpisode ? (
                    <button type="button" className="player-icon" aria-label="Next episode" title="Next episode" onClick={() => leaveTo(stream.nextEpisode, true)}>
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
                  {(state.chapters?.length ?? 0) > 0 ? (
                    <button type="button" className={"player-icon" + (menu === "chapters" ? " active" : "")} aria-label="Chapters" aria-haspopup="dialog" aria-expanded={menu === "chapters"} title="Chapters" onClick={() => setMenu(menu === "chapters" ? null : "chapters")}>
                      <Icon path={icons.chapters} />
                    </button>
                  ) : null}
                  <button type="button" className="player-icon" aria-label="Change source" title="Change source" onClick={() => { const sample = lastNativeSnapshot.current ?? stateRef.current; if (sample) saveProgress({ ...sample, position: lastKnownPosition.current ?? sample.position }, current, true); leaveTo(stream?.changeSource, false); }}>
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
          {(() => {
            if (!stream?.nextEpisode || nextUpDismissed || menu || infoOpen) return null;
            const remaining = typeof state.duration === "number" && typeof displayPosition === "number" ? state.duration - displayPosition : null;
            if (remaining === null || !Number.isFinite(remaining) || remaining > 45 || remaining < 1) return null;
            const ep = (stream.episodes ?? []).find((item) => !item.current && (!item.date || !Number.isFinite(Date.parse(item.date)) || Date.parse(item.date) <= Date.now()));
            if (!ep) return null;
            return (
              <aside className="player-nextup" aria-label="Next episode">
                <div className="player-nextup-thumb">{ep.still ? <img src={ep.still} alt="" loading="lazy" /> : <span className="player-episode-thumb-fallback">S{ep.season} E{ep.number}</span>}</div>
                <div className="player-nextup-copy">
                  <span>Next episode</span>
                  <b>S{ep.season} E{ep.number} · {ep.title || "Episode " + ep.number}</b>
                  <small>{autoplay ? "Autoplay is on" : "Autoplay is off"}</small>
                  <div className="player-nextup-actions">
                    <button type="button" className="mv-btn primary compact" onClick={() => leaveTo(stream.nextEpisode, true)}>Watch next</button>
                    <button type="button" className="mv-btn compact" onClick={() => setNextUpDismissed(true)}>Dismiss</button>
                  </div>
                </div>
              </aside>
            );
          })()}
          {autoNext ? (
            <aside className="player-autonext" role="status" aria-live="polite">
              <span>Up next</span>
              <b>Starting next episode in {autoNext.seconds}s</b>
              <small>Playback advances automatically. Cancel to stay on this title.</small>
              <div className="player-nextup-actions">
                <button type="button" className="mv-btn primary compact" onClick={() => { const pending = autoNext; setAutoNext(null); pending.next(); }}>Play next now</button>
                <button type="button" className="mv-btn compact" onClick={() => { setAutoNext(null); stream?.close(); resetPlayback(); say("Playback ended."); }}>Cancel</button>
              </div>
            </aside>
          ) : null}
          {menu === "chapters" ? (
            <div className="player-popover" role="dialog" aria-label="Chapters" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Chapters</strong><button type="button" className="player-popover-close" aria-label="Close chapters panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                {(state.chapters ?? []).map((chapter, index) => {
                  const chapters = state.chapters ?? [];
                  const next = chapters[index + 1]?.time;
                  const currentPosition = displayPosition ?? 0;
                  const active = currentPosition >= chapter.time && (next === undefined || currentPosition < next);
                  return (
                    <button type="button" key={index + ":" + chapter.time} className={"player-option" + (active ? " selected" : "")} aria-pressed={active} onClick={() => { setMenu(null); requestSeek(chapter.time); }}>
                      <span className="player-option-copy"><b>{chapter.title || "Chapter " + (index + 1)}</b><small>{formatClock(chapter.time)}</small></span>
                      {active ? <span className="player-option-check">✓</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {menu === "audio" ? (
            <div className="player-popover" role="dialog" aria-label="Audio tracks" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Audio</strong><button type="button" className="player-popover-close" aria-label="Close audio panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                {(state.tracks ?? []).filter((track) => track.kind === "audio").map((track) => (
                  <button type="button" key={track.id} className={"player-option" + (track.selected ? " selected" : "")} aria-pressed={track.selected} onClick={() => { saveOverride(stream?.id ?? current, { audio: track.id }); void command({ audioTrack: track.id }); }}>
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
                <button type="button" className={"player-option" + (!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected) ? " selected" : "")} aria-pressed={!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected)} onClick={() => { saveOverride(stream?.id ?? current, { subtitle: 0 }); void command({ subtitleTrack: 0 }); }}><span className="player-option-copy"><b>Off</b><small>Hide all subtitles</small></span>{!(state.tracks ?? []).some((track) => track.kind === "sub" && track.selected) ? <span className="player-option-check">✓</span> : null}</button>
                {(state.tracks ?? []).filter((track) => track.kind === "sub").map((track) => (
                  <button type="button" key={track.id} className={"player-option" + (track.selected ? " selected" : "")} aria-pressed={track.selected} onClick={() => { saveOverride(stream?.id ?? current, { subtitle: track.id }); void command({ subtitleTrack: track.id }); }}>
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
            <div className="player-popover settings" role="dialog" aria-label="Playback settings" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Playback settings</strong><button type="button" className="player-popover-close" aria-label="Close playback settings" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                <div className="player-setting-block"><span>Playback speed · {state.speed ?? 1}×</span><div className="player-chip-row">{[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => <button type="button" key={speed} className={"player-chip" + ((state.speed ?? 1) === speed ? " selected" : "")} onClick={() => void command({ speed })}>{speed}×</button>)}</div></div>
                <div className="player-setting-block"><span>Aspect ratio</span><div className="player-chip-row">{[["Original", 0], ["16:9", 1], ["4:3", 2], ["2.39:1", 3]].map(([label, index]) => <button type="button" key={String(label)} className="player-chip" onClick={() => void command({ aspect: Number(index) })}>{String(label)}</button>)}</div></div>
                <div className="player-setting-block"><span>Video fit</span><div className="player-chip-row">{[["Fit", 0], ["Fill", 1], ["Original size", 2]].map(([label, index]) => <button type="button" key={String(label)} className={"player-chip" + ((settings.aspectMode ?? 0) === Number(index) ? " selected" : "")} onClick={() => changeSetting({ aspectMode: Number(index) }, { aspectMode: Number(index) })}>{String(label)}</button>)}</div></div>
                <div className="player-setting-block"><span>Hardware decoding · {state.hw || "Unknown"}</span><div className="player-chip-row"><button type="button" className={"player-chip" + ((settings.hwdec ?? "auto-safe") === "auto-safe" ? " selected" : "")} onClick={() => changeSetting({ hwdec: "auto-safe" }, { hwdec: 0 })}>Auto-safe</button><button type="button" className={"player-chip" + ((settings.hwdec ?? "auto-safe") === "nvdec-copy" ? " selected" : "")} onClick={() => changeSetting({ hwdec: "nvdec-copy" }, { hwdec: 2 })}>NVIDIA NVDEC</button><button type="button" className={"player-chip" + ((settings.hwdec ?? "auto-safe") === "no" ? " selected" : "")} onClick={() => changeSetting({ hwdec: "no" }, { hwdec: 1 })}>Software</button></div></div>
                <div className="player-setting-block"><span>Audio / subtitle sync</span><div className="player-chip-row"><button type="button" className="player-chip" onClick={() => void command({ audioDelay: Math.max(-10000, Math.round(1000 * (state.audio_delay ?? 0)) - 100) })}>Audio −100 ms</button><button type="button" className="player-chip" onClick={() => void command({ audioDelay: Math.min(10000, Math.round(1000 * (state.audio_delay ?? 0)) + 100) })}>Audio +100 ms</button><button type="button" className="player-chip" onClick={() => void command({ subtitleDelay: Math.max(-60000, Math.round(1000 * (state.subtitle_delay ?? 0)) - 100) })}>Subtitle −100 ms</button><button type="button" className="player-chip" onClick={() => void command({ subtitleDelay: Math.min(60000, Math.round(1000 * (state.subtitle_delay ?? 0)) + 100) })}>Subtitle +100 ms</button></div></div>
                <div className="player-setting-block"><span>Advanced</span><div className="player-chip-row"><button type="button" className={"player-chip" + (infoOpen ? " selected" : "")} onClick={() => setInfoOpen((value) => !value)}>Playback diagnostics</button><button type="button" className="player-chip" onClick={() => { const sample = lastNativeSnapshot.current ?? stateRef.current; if (sample) saveProgress({ ...sample, position: lastKnownPosition.current ?? sample.position }, current, true); leaveTo(stream?.changeSource, false); }}>Change source</button></div></div>
              </div>
            </div>
          ) : null}
          {menu === "episodes" && stream?.episodes?.length ? (
            <div className="player-popover episodes" role="dialog" aria-label="Episodes" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMenu(null); } }}>
              <div className="player-popover-head"><strong>Episodes</strong><button type="button" className="player-popover-close" aria-label="Close episodes panel" onClick={() => setMenu(null)}><Icon path={icons.stop}/></button></div>
              <div className="player-popover-scroll">
                {(() => {
                  const now = Date.now();
                  const items = (stream.episodes ?? []).filter((item, _index, list) => {
                    const released = !item.date || !Number.isFinite(Date.parse(item.date)) || Date.parse(item.date as string) <= now;
                    if (released || item.current) return true;
                    const upcoming = list.filter((c) => c.date && Number.isFinite(Date.parse(c.date as string)) && Date.parse(c.date as string) > now && !c.current);
                    return upcoming[0] === item;
                  });
                  const seasons = Array.from(new Set(items.map((i) => i.season)));
                  const currentSeason = items.find((i) => i.current)?.season ?? seasons[seasons.length - 1] ?? items[0]?.season;
                  const selectedSeason = episodeSeason ?? currentSeason;
                  const seasonItems = items.filter((i) => i.season === selectedSeason);
                  return (<>
                    {seasons.length > 1 ? <div className="player-season-row">{seasons.map((s) => <button type="button" key={s} className={"player-chip" + (s===selectedSeason?" selected":"")} onClick={() => setEpisodeSeason(s)}>Season {s}</button>)}</div> : null}
                    {seasonItems.map((item) => {
                      const released = !item.date || !Number.isFinite(Date.parse(item.date)) || Date.parse(item.date) <= now;
                      const upcoming = !released;
                      const disabled = upcoming && !item.current;
                      return (
                        <button type="button" key={item.season + ":" + item.number} className={"player-episode-card" + (item.current ? " selected" : "") + (upcoming ? " upcoming" : "")} disabled={disabled} data-current={item.current ? "true" : undefined} ref={(node) => { if (item.current && node && menu === "episodes") node.scrollIntoView({ block: "nearest" }); }} onClick={() => { if (disabled) return; leaveTo(() => stream.onSelectEpisode?.(item.season, item.number), true); }}>
                          <span className="player-episode-thumb">
                            {item.still ? <img src={item.still} alt="" loading="lazy" /> : <span className="player-episode-thumb-fallback">S{item.season} E{item.number}</span>}
                            {upcoming ? <span className="player-episode-badge upcoming">Upcoming</span> : null}
                            {item.current ? <span className="player-episode-badge">Now playing</span> : null}
                            {typeof item.progress === "number" && item.progress > 0 && item.progress < 0.98 ? <span className="player-episode-progress"><span style={{width: Math.round(item.progress*100)+"%"}} /></span> : null}
                          </span>
                          <span className="player-episode-meta">
                            <small>S{item.season} E{item.number}{item.runtime ? " · " + item.runtime + " min" : ""}{upcoming && item.date ? " · " + item.date : ""}</small>
                            <b>{item.title || "Episode " + item.number}</b>
                            <small>{upcoming ? ("Available " + (item.date || "soon")) : item.current ? "Now playing" : item.completed ? "Watched" : "Released · source not checked"}</small>
                          </span>
                        </button>
                      );
                    })}
                  </>);
                })()}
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
                  State: nativeStateLabel,
                  "Native state": state.state || "unknown",
                  "First video frame": typeof state.first_frame === "boolean" ? (state.first_frame ? "Presented" : "Not presented") : "Unknown",
                  "Video output": state.video_configured ? "Configured" : "Not configured",
                  Seekable: state.seekable === false ? "No" : state.seekable === true ? "Yes" : "Unknown",
                  Session: String(state.session ?? "—"),
                  Transport: state.transport || (stream ? "https-loopback" : "local-file"),
                  "Audio output": state.ao || "Unknown",
                  "Audio device": state.audio_device || "Automatic",
                  Buffered: buffered !== null ? buffered.toFixed(1) + " s" : "Unavailable",
                  "Cache speed": state.cache_speed ? (state.cache_speed / 1024).toFixed(0) + " KiB/s" : "Unavailable",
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
                  "Native events": (state.diagnostics ?? []).slice(-12).reverse().join(" · ") || "No events recorded",
                }} />
                <div className="actions">
                  <button type="button" className="primary" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify(diagnosticsReport(), null, 2)).catch(() => undefined); }}>Copy redacted diagnostics</button>
                </div>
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
