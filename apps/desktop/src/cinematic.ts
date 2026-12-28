import type { Progress } from "@movirune/api-client";
import type { Title } from "@movirune/types";
import { isLiveChannelId } from "./mediaIdentity";

export type CinematicProgress = {
  position: number;
  duration: number;
  completed: boolean;
  series?: string;
};

export type ContinueWatchingEntry = CinematicProgress & {
  id: string;
  name: string;
  local: boolean;
  poster?: string;
  backdrop?: string;
  episode?: string;
};

export type GuestProgressMap = Record<
  string,
  { name: string; position: number; duration: number; completed: boolean }
>;

export type TrailerRecord = { Name: string; Key: string; Site: string };

export function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "–";
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return hours + ":" + String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }
  return minutes + ":" + String(secs).padStart(2, "0");
}

export function progressFraction(progress?: CinematicProgress): number {
  if (!progress || progress.duration <= 0 || progress.position <= 0) return 0;
  return Math.max(0, Math.min(1, progress.position / progress.duration));
}

export function remainingLabel(progress: CinematicProgress): string {
  if (progress.completed || progress.position >= progress.duration) return "Completed";
  const remaining = Math.max(0, progress.duration - progress.position);
  if (remaining < 60) return Math.max(1, Math.floor(remaining)) + "s left";
  const minutes = Math.floor(remaining / 60);
  if (minutes < 60) return minutes + " min left";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours + "h" + (rest ? " " + rest + "m" : "") + " left";
}

export function selectContinueWatching(
  guestProgress: GuestProgressMap,
  history: Map<string, Progress> | undefined,
  titles: Title[],
): ContinueWatchingEntry[] {
  const indexed = new Map(titles.map((title) => [title.id, title]));
  const entries: ContinueWatchingEntry[] = [];
  const seen = new Set<string>();
  if (history) {
    for (const [id, progress] of history) {
      if (isLiveChannelId(id) || progress.position <= 0 || progress.duration <= 0) continue;
      const title = indexed.get(id);
      entries.push({
        ...progress,
        id,
        name: title?.title ?? id,
        local: false,
        poster: title?.poster,
        backdrop: title?.backdrop,
        episode: progress.series,
      });
      seen.add(id);
    }
  } else {
    for (const [id, progress] of Object.entries(guestProgress)) {
      if (isLiveChannelId(id) || progress.position <= 0 || progress.duration <= 0) continue;
      const title = indexed.get(id);
      entries.push({
        ...progress,
        id,
        name: title?.title ?? progress.name,
        local: id.startsWith("local:"),
        poster: title?.poster,
        backdrop: title?.backdrop,
      });
      seen.add(id);
    }
  }
  return entries
    .filter((entry) => !entry.completed)
    .sort((a, b) => b.position / b.duration - a.position / a.duration)
    .slice(0, 16);
}

export function nextIndex(current: number, length: number): number {
  if (length <= 0) return 0;
  return (current + 1) % length;
}

export function trailerUrls(trailer: TrailerRecord): {
  embed?: string;
  external?: string;
} {
  if (trailer.Site !== "YouTube") return {};
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(trailer.Key)) return {};
  const key = encodeURIComponent(trailer.Key);
  return {
    embed:
      "https://www.youtube-nocookie.com/embed/" +
      key +
      "?autoplay=1&enablejsapi=1&rel=0&modestbranding=1&playsinline=1",
    external: "https://www.youtube.com/watch?v=" + key,
  };
}

export function sourceTypeLabel(source: { kind: string }): string {
  return source.kind === "https" ? "HTTPS source" : source.kind;
}
