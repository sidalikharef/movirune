import type { ActivityUpdate } from "@movirune/api-client";

export type ActivityMediaKind = "movie" | "episode" | "series" | "local" | "addon";

export function activityMediaKind(item: string): ActivityMediaKind {
  if (/^local:/i.test(item)) return "local";
  if (/^addon:/i.test(item)) return "addon";
  if (/^tmdb:tv:\d+:[^:]+:/i.test(item) || /^tmdb:tv:\d+:s\d+:e\d+$/i.test(item) || /:s\d+:e\d+$/i.test(item)) return "episode";
  if (/^tmdb:tv:\d+$/i.test(item)) return "series";
  return "movie";
}

/** Tracks confirmed wall-clock playback only. Seeking or saved position never
 * adds watched time; duplicate/retried snapshots are monotonic cumulative. */
export class ViewingActivityRecorder {
  readonly sessionKey: string;
  private watchedSeconds = 0;
  private lastTick: number | null = null;
  private completed = false;
  private lastSentSeconds = -1;
  private lastSentCompleted = false;

  private durationSeconds: number;

  constructor(readonly item: string, durationSeconds = 0, sessionKey?: string) {
    this.sessionKey = sessionKey ?? crypto.randomUUID();
    this.durationSeconds = Math.max(0, Math.floor(durationSeconds));
  }

  setDuration(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.durationSeconds = Math.min(172800, Math.floor(seconds));
    this.watchedSeconds = Math.min(this.watchedSeconds, this.durationSeconds);
  }

  tick(active: boolean, now = Date.now()) {
    if (!active) {
      this.lastTick = null;
      return;
    }
    if (this.lastTick !== null) {
      const elapsed = (now - this.lastTick) / 1000;
      if (Number.isFinite(elapsed) && elapsed > 0 && elapsed <= 30) {
        this.watchedSeconds += elapsed;
        if (this.durationSeconds > 0) this.watchedSeconds = Math.min(this.watchedSeconds, this.durationSeconds);
        this.watchedSeconds = Math.min(this.watchedSeconds, 172800);
      }
    }
    this.lastTick = now;
  }

  markCompleted(completed = true) {
    this.completed = this.completed || completed;
  }

  build(): ActivityUpdate | null {
    const watchedSeconds = Math.max(0, Math.floor(this.watchedSeconds));
    if (watchedSeconds === 0 && !this.completed) return null;
    return {
      sessionKey: this.sessionKey,
      item: this.item,
      mediaKind: activityMediaKind(this.item),
      watchedSeconds,
      duration: Math.max(0, Math.floor(this.durationSeconds)),
      completed: this.completed,
    };
  }
}
