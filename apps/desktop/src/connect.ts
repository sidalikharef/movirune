import { useEffect, useState, type MutableRefObject } from "react";
import type {
  Accounts,
  ConnectCapabilities,
  ConnectCommand,
  ConnectController,
  ConnectPlayback,
  ConnectTrack,
} from "@movirune/api-client";

export type ConnectBridge = {
  snapshot: ConnectPlayback | null;
  seekable: boolean;
  nextEpisode: boolean;
  previousEpisode: boolean;
  handler: ((command: ConnectCommand) => Promise<{ status: "completed" | "failed"; error?: string }>) | null;
};

export function createConnectBridge(): ConnectBridge {
  return { snapshot: null, seekable: false, nextEpisode: false, previousEpisode: false, handler: null };
}

export function idlePlayback(): ConnectPlayback {
  return { state: "idle", position: 0, duration: 0, volume: 0, muted: false };
}

const clean = (value: unknown, max: number) => {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]/g, " ").trim().slice(0, max);
};

function validArtwork(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= 240 && !text.includes("..") && /^https:\/\/image\.tmdb\.org\/t\/p\/[A-Za-z0-9/_.-]{1,180}$/.test(text) ? text : "";
}

function sanitizeTracks(raw: unknown): ConnectTrack[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const tracks: ConnectTrack[] = [];
  for (const item of raw.slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<ConnectTrack>;
    if (!Number.isInteger(entry.id) || (entry.id as number) < 0 || (entry.id as number) > 9999 || seen.has(entry.id as number)) continue;
    const label = clean(entry.label, 80);
    if (!label) continue;
    seen.add(entry.id as number);
    tracks.push({ id: entry.id as number, label, ...(entry.selected ? { selected: true } : {}) });
  }
  return tracks;
}

export function playbackForServer(raw: ConnectPlayback | null): ConnectPlayback {
  if (!raw) return idlePlayback();
  const states: ConnectPlayback["state"][] = ["idle", "loading", "playing", "paused", "buffering", "ended", "error"];
  const state = states.includes(raw.state) ? raw.state : "idle";
  const position = Number.isFinite(raw.position) ? Math.max(0, Math.min(31536000, raw.position)) : 0;
  const duration = Number.isFinite(raw.duration) ? Math.max(0, Math.min(31536000, raw.duration)) : 0;
  const volume = Number.isFinite(raw.volume) ? Math.max(0, Math.min(1, raw.volume)) : 0;
  const item = clean(raw.item, 128);
  const mediaType = raw.mediaType === "movie" || raw.mediaType === "series" || raw.mediaType === "episode" || raw.mediaType === "live" ? raw.mediaType : undefined;
  const poster = validArtwork(raw.poster);
  const backdrop = validArtwork(raw.backdrop);
  const season = Number.isInteger(raw.season) && (raw.season as number) >= 0 && (raw.season as number) <= 10000 ? raw.season : undefined;
  const episode = Number.isInteger(raw.episode) && (raw.episode as number) >= 0 && (raw.episode as number) <= 10000 ? raw.episode : undefined;
  return {
    state,
    position: duration > 0 ? Math.min(position, duration) : position,
    duration,
    volume,
    muted: Boolean(raw.muted),
    ...(item ? { item } : {}),
    ...(mediaType ? { mediaType } : {}),
    ...(clean(raw.title, 200) ? { title: clean(raw.title, 200) } : {}),
    ...(clean(raw.subtitle, 160) ? { subtitle: clean(raw.subtitle, 160) } : {}),
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    ...(clean(raw.episodeTitle, 200) ? { episodeTitle: clean(raw.episodeTitle, 200) } : {}),
    ...(poster ? { poster } : {}),
    ...(backdrop ? { backdrop } : {}),
    ...(sanitizeTracks(raw.audioTracks).length ? { audioTracks: sanitizeTracks(raw.audioTracks) } : {}),
    ...(sanitizeTracks(raw.subtitleTracks).length ? { subtitleTracks: sanitizeTracks(raw.subtitleTracks) } : {}),
  };
}

export function capabilitiesFor(bridge: ConnectBridge, profileRestricted: boolean): ConnectCapabilities {
  const off: ConnectCapabilities = {
    play: false, pause: false, resume: false, stop: false, seek: false, volume: false, mute: false,
    nextEpisode: false, previousEpisode: false, audioTracks: false, subtitleTracks: false, handoff: false,
  };
  if (profileRestricted || !bridge.handler) return off;
  const snapshot = bridge.snapshot;
  const active = Boolean(snapshot && snapshot.state !== "idle");
  if (!active) return off;
  return {
    play: true,
    pause: true,
    resume: true,
    stop: true,
    seek: bridge.seekable,
    volume: true,
    mute: true,
    nextEpisode: bridge.nextEpisode,
    previousEpisode: bridge.previousEpisode,
    audioTracks: Boolean(snapshot?.audioTracks?.length),
    subtitleTracks: Boolean(snapshot?.subtitleTracks?.length),
    handoff: false,
  };
}

export function useDesktopConnect({
  api,
  sessionId,
  profileId,
  profileRestricted,
  bridge,
}: {
  api?: Accounts;
  sessionId?: string;
  profileId?: string;
  profileRestricted: boolean;
  bridge: MutableRefObject<ConnectBridge>;
}) {
  const [enabled, setEnabled] = useState(false);
  const [controllers, setControllers] = useState<ConnectController[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const active = Boolean(api && sessionId && profileId && !profileRestricted);
  const bridgeRef = bridge;

  useEffect(() => {
    if (!active || !api || !profileId) {
      setEnabled(false);
      setControllers([]);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const beat = async () => {
      if (cancelled) return;
      try {
        const result = await api.connectPresence({
          profileId,
          capabilities: capabilitiesFor(bridgeRef.current, profileRestricted),
          playback: playbackForServer(bridgeRef.current.snapshot),
        });
        if (cancelled) return;
        setEnabled(Boolean(result.remoteEnabled));
        setControllers(Array.isArray(result.controllers) ? result.controllers : []);
        setError("");
      } catch {
        if (!cancelled) setError("Remote-control presence is unavailable. Check your connection.");
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void beat(), 5000);
      }
    };
    void beat();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active, api, profileId, profileRestricted, refresh, bridgeRef]);

  useEffect(() => {
    if (!active || !enabled || !api) return;
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;
    const poll = async () => {
      if (cancelled) return;
      if (!inFlight) {
        inFlight = true;
        try {
          const result = await api.connectPoll();
          if (cancelled) return;
          if (Array.isArray(result.controllers)) setControllers(result.controllers);
          for (const command of Array.isArray(result.commands) ? result.commands : []) {
            let status: "completed" | "failed" = "completed";
            let code: string | undefined;
            const handler = bridgeRef.current.handler;
            if (!handler) {
              status = "failed";
              code = "no_player";
            } else {
              try {
                const outcome = await handler(command);
                status = outcome.status;
                code = outcome.error;
              } catch {
                status = "failed";
                code = "command_failed";
              }
            }
            try {
              await api.connectAck(command.id, status, status === "failed" ? (code || "command_failed") : undefined);
            } catch {
              // Expired or already acknowledged commands need no client recovery.
            }
          }
        } catch {
          // Transient network failure; the bounded poll retries.
        } finally {
          inFlight = false;
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active, enabled, api, bridgeRef]);

  async function toggle(next: boolean) {
    if (!api || !active || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.connectSettings(next);
      setEnabled(Boolean(result.remoteEnabled));
      if (!result.remoteEnabled) setControllers([]);
      setRefresh((value) => value + 1);
    } catch {
      setError("Remote control could not be updated. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || !api) return;
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;
    const seen = new Set<string>();
    const poll = async () => {
      if (cancelled) return;
      if (!inFlight) {
        inFlight = true;
        try {
          const result = await api.connectHandoffPoll();
          if (cancelled) return;
          for (const handoff of Array.isArray(result.outgoing) ? result.outgoing : []) {
            if (handoff.status !== "started" || seen.has(handoff.id)) continue;
            seen.add(handoff.id);
            const bridge = bridgeRef.current;
            if (bridge.handler && bridge.snapshot?.item === handoff.intent.item && bridge.snapshot.state === "playing") {
              await bridge.handler({ id: handoff.id, sequence: 1, type: "pause" }).catch(() => undefined);
            }
          }
        } catch {
          // Transient network failure; the next bounded poll retries.
        } finally {
          inFlight = false;
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 3000);
    };
    timer = window.setTimeout(() => void poll(), 1500);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active, api, bridgeRef]);

  return { enabled, controllers, busy, error, available: active, toggle };
}
