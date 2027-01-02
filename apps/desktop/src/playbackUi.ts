export type NativePlaybackSnapshot = {
  state?: string;
  session?: number;
  first_frame?: boolean;
  rebuffering?: boolean;
  paused?: boolean;
  buffering?: boolean;
  seekable?: boolean | null;
  duration?: number | null;
  position?: number | null;
  error?: string | null;
};

export type LoadingStage = "resolving" | "connecting";

export function videoReady(sample: NativePlaybackSnapshot | null | undefined): boolean {
  if (!sample) return false;
  if (typeof sample.first_frame === "boolean") return sample.first_frame;
  if (sample.state) {
    return ["playing", "paused", "seeking", "buffering", "ready"].includes(sample.state);
  }
  return Boolean(
    (sample.position !== null && sample.position !== undefined) ||
      (sample.duration !== null && sample.duration !== undefined),
  );
}

export function loadingPhase(input: {
  failed: boolean;
  nativeState?: string;
  hasSnapshot: boolean;
  launchStage: LoadingStage;
}): "failed" | "resolving" | "connecting" | "initializing" | "first_frame" | "buffering" | "reconnecting" {
  if (input.failed) return "failed";
  if (input.nativeState === "reconnecting") return "reconnecting";
  if (!input.hasSnapshot) return input.launchStage === "resolving" ? "resolving" : "connecting";
  if (input.nativeState === "connecting") return "connecting";
  if (input.nativeState === "buffering" || input.nativeState === "stalled") return "buffering";
  if (input.nativeState === "ready" || input.nativeState === "playing") return "first_frame";
  return "initializing";
}

export function nativeStateLabel(sample: NativePlaybackSnapshot | null | undefined): string {
  const labels: Record<string, string> = {
    connecting: "Connecting",
    buffering: "Buffering",
    initializing: "Initializing video",
    ready: "Preparing video",
    playing: "Playing",
    paused: "Paused",
    seeking: "Seeking",
    stalled: "Stalled",
    reconnecting: "Reconnecting",
    ended: "Ended",
    failed: "Failed",
    cancelled: "Stopped",
    stopped: "Stopped",
  };
  if (sample?.state === "buffering" && sample.rebuffering) return "Rebuffering";
  const phase = sample?.state ?? "";
  return labels[phase] ?? (sample?.buffering ? "Buffering" : sample?.paused ? "Paused" : "Playing");
}

export function snapshotBelongsToSession(
  expected: number | undefined,
  next: { session?: number },
): "accept" | "stale" | "pending" {
  if (expected === undefined) return "pending";
  if (expected === 0) return "accept";
  if (next.session === undefined) return "accept";
  return next.session === expected ? "accept" : "stale";
}

export function canSeek(sample: NativePlaybackSnapshot | null | undefined): boolean {
  return Boolean(sample && sample.seekable !== false && sample.duration !== null && sample.duration !== undefined && sample.duration > 0);
}

export function loadingOverlayVisible(
  sample: NativePlaybackSnapshot | null | undefined,
  target: boolean,
  starting: boolean,
  failed: boolean,
): boolean {
  if (failed) return true;
  if (!target) return starting;
  return !sample || !videoReady(sample);
}

export function seekIndicatorVisible(sample: NativePlaybackSnapshot | null | undefined, previewing: boolean): boolean {
  return previewing || sample?.state === "seeking";
}

export function bufferingIndicatorVisible(sample: NativePlaybackSnapshot | null | undefined): boolean {
  if (!sample) return false;
  if (sample.state === "buffering" || sample.state === "stalled") return true;
  return Boolean(sample.buffering) && sample.state !== "paused";
}

export function derivedVisibilityPhase(sample: NativePlaybackSnapshot | null | undefined): "loading" | "playing" | "paused" | "idle" {
  if (!sample || !videoReady(sample)) return "loading";
  if (["buffering", "stalled", "seeking"].includes(sample.state ?? "")) return "loading";
  if (sample.state === "paused" || sample.paused) return "paused";
  return "playing";
}
