import { type Entry, type Progress, type Change, type TVAccounts } from "./api";

// Match desktop identities exactly; no provider URLs, private media or raw
// credentials are written to storage.
export const entryKey = (kind: string, item: string) => kind + "|" + item;
export function mediaIdentity(value: string) {
  const match = /^(tmdb:(movie|tv):(\d+))(?::s(\d+):e(\d+))?$/.exec(value);
  if (!match || (match[2] === "movie" && match[4])) return;
  const id = Number(match[3]),
    season = Number(match[4]),
    episode = Number(match[5]);
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    (match[4] &&
      (!Number.isSafeInteger(season) ||
        !Number.isSafeInteger(episode) ||
        season <= 0 ||
        episode <= 0))
  )
    return;
  return {
    parent: match[1],
    kind: match[2] as "movie" | "tv",
    id,
    season: match[4] ? season : undefined,
    episode: match[5] ? episode : undefined,
  };
}
export function watchIdentity(
  parent: string,
  episode?: { Season: number; Number: number },
) {
  return episode
    ? parent + ":s" + episode.Season + ":e" + episode.Number
    : parent;
}
export function progressValue(
  position: number,
  duration: number,
  ended: boolean,
  series?: string,
): Progress | undefined {
  if (
    !Number.isFinite(position) ||
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > 31536000 ||
    position < 0
  )
    return;
  const d = Math.floor(duration),
    p = Math.min(d, Math.floor(position));
  return {
    position: ended ? d : p,
    duration: d,
    completed: ended || p === d,
    ...(series ? { series } : {}),
  };
}
export function mutationKey() {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return (
    "vidaa-" +
    Array.from(bytes, (v) => ("0" + v.toString(16)).slice(-2)).join("")
  );
}
export async function pullLibrary(
  api: TVAccounts,
  profile: string,
  active: () => boolean,
): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>();
  let cursor = 0;
  // Bounded snapshot. Never write with a guessed revision if it is incomplete.
  for (let page = 0; page < 20; page++) {
    if (!active()) throw Error("Profile changed.");
    const next = await api.pull(profile, cursor);
    if (!active()) throw Error("Profile changed.");
    if (
      !next ||
      !Array.isArray(next.entries) ||
      next.entries.length > 50 ||
      !Number.isSafeInteger(next.cursor) ||
      next.cursor < cursor
    )
      throw Error("Library unavailable.");
    for (const e of next.entries) entries.set(entryKey(e.kind, e.item), e);
    if (!next.more) return entries;
    if (next.cursor <= cursor) throw Error("Library unavailable.");
    cursor = next.cursor;
  }
  throw Error("Library is too large for this TV preview. No records changed.");
}
export function nextChange(
  entries: Map<string, Entry>,
  change: Omit<Change, "key" | "base">,
  key: string,
): Change {
  return {
    ...change,
    key,
    base: entries.get(entryKey(change.kind, change.item))?.revision || 0,
  };
}
