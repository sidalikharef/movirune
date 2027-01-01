import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  Accounts,
  Change,
  Entry,
  ManifestInfo,
  Preferences,
  Progress,
} from "@movirune/api-client";

export type LocalProgress = {
  name: string;
  position: number;
  duration: number;
  completed: boolean;
};
export type GuestProvider = { id: string; name: string; category: string; enabled: boolean; removed: boolean; builtin: boolean; description: string };
export type LocalCollection = { id: string; name: string; items: string[] };
export type LocalAddon = { origin: string; manifest: ManifestInfo; enabled: boolean };
export type Guest = {
  saved: string[];
  favorites: string[];
  collections: LocalCollection[];
  addons: LocalAddon[];
  hidden: string[];
  progress: Record<string, LocalProgress>;
  providers: GuestProvider[];
  error: boolean;
};
export const defaults: Preferences = {
  language: "en",
  audio: "en",
  subtitles: "off",
  autoplay: false,
  hidden: [],
  sourceSort: "best",
  interfaceLanguage: "en",
  preferredGenres: [],
  preferredLanguages: [],
  region: "",
  rewatch: false,
};
const oldKey = "movirune:demo:v1";

export function resumeSeconds(value?: Progress): number {
  if (
    !value ||
    value.completed ||
    value.duration <= 0 ||
    value.position <= 0 ||
    value.position >= value.duration
  )
    return 0;
  return Math.min(31536000, Math.floor(value.position));
}
export function checkpointDue(
  last: number,
  position: number,
  duration: number,
): boolean {
  if (
    !Number.isFinite(position) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    position < 0 ||
    position > duration
  )
    return false;
  return position >= duration || position - last >= 15;
}

let db: Promise<IDBDatabase> | undefined;
function open() {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("movirune-state", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("local");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
async function local(key: string, value?: string): Promise<string | null> {
  if (isTauri() && key === "guest") {
    return invoke("guest_state", { value: value ?? null });
  }
  const store = await open();
  return new Promise((resolve, reject) => {
    const tx = store.transaction(
      "local",
      value === undefined ? "readonly" : "readwrite",
    );
    const table = tx.objectStore("local");
    const req = value === undefined ? table.get(key) : table.put(value, key);
    tx.oncomplete = () =>
      resolve(value === undefined ? (req.result ?? null) : null);
    tx.onabort = () => reject(tx.error);
  });
}
const journal = "movirune:guest:pending";
let writes = Promise.resolve();
const defaultGuestProviders: GuestProvider[] = [
  { id: "tmdb", name: "TMDB discovery", category: "movies", enabled: true, removed: false, builtin: true, description: "Metadata discovery through a configured Movirune account service. No credentials are stored in the client." },
  { id: "tvmaze", name: "TVmaze series", category: "tv", enabled: false, removed: false, builtin: true, description: "Public TVmaze series metadata search through a configured account service." },
  { id: "local-media", name: "Personal media", category: "personal", enabled: true, removed: false, builtin: true, description: "Local files chosen on this device." },
];

function normalizeGuest(value: unknown): Guest {
  const v = (value ?? {}) as Partial<Guest>;
  const strings = (a: unknown): string[] =>
    Array.isArray(a)
      ? a.filter((x): x is string => typeof x === "string").slice(0, 512)
      : [];
  const providersRaw = Array.isArray(v.providers) ? v.providers : [];
  const seen = new Set<string>();
  const providers: GuestProvider[] = [];
  for (const raw of providersRaw.slice(0, 64)) {
    const p = (raw ?? {}) as Partial<GuestProvider>;
    if (typeof p.id !== "string" || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    providers.push({
      id: p.id.slice(0, 64),
      name: typeof p.name === "string" ? p.name.slice(0, 120) : p.id,
      category: typeof p.category === "string" ? p.category.slice(0, 32) : "movies",
      enabled: !!p.enabled && !p.removed,
      removed: !!p.removed,
      builtin: !!p.builtin,
      description: typeof p.description === "string" ? p.description.slice(0, 300) : "",
    });
  }
  for (const d of defaultGuestProviders) if (!seen.has(d.id)) providers.push(d);
  const progress: Record<string, LocalProgress> = {};
  if (v.progress && typeof v.progress === "object") {
    for (const [key, raw] of Object.entries(v.progress as Record<string, unknown>).slice(0, 512)) {
      const p = (raw ?? {}) as Partial<LocalProgress>;
      if (typeof p.name !== "string" || typeof p.position !== "number" || typeof p.duration !== "number") continue;
      if (p.position < 0 || p.duration <= 0 || p.position > p.duration || p.duration > 31536000) continue;
      progress[key] = {
        name: p.name.slice(0, 180),
        position: Math.floor(p.position),
        duration: Math.floor(p.duration),
        completed: !!p.completed || p.position >= p.duration,
      };
    }
  }
  const collections: LocalCollection[] = [];
  const collectionIds = new Set<string>();
  if (Array.isArray(v.collections)) {
    for (const raw of v.collections.slice(0, 64)) {
      const c = (raw ?? {}) as Partial<LocalCollection>;
      if (typeof c.id !== "string" || !c.id || collectionIds.has(c.id) || typeof c.name !== "string" || !c.name.trim()) continue;
      collectionIds.add(c.id);
      collections.push({
        id: c.id.slice(0, 64),
        name: c.name.trim().slice(0, 80),
        items: strings(c.items).slice(0, 200),
      });
    }
  }
  const favorites = strings(v.favorites).filter((id) => /^[A-Za-z0-9][A-Za-z0-9:._-]{0,89}$/.test(id)).slice(0, 512);
  const addons: LocalAddon[] = [];
  if (Array.isArray(v.addons)) {
    for (const raw of v.addons.slice(0, 32)) {
      const entry = (raw ?? {}) as Partial<LocalAddon>;
      if (typeof entry.origin !== "string" || !entry.origin.startsWith("https://") || !entry.origin.endsWith("/manifest.json")) continue;
      if (!entry.manifest || typeof entry.manifest !== "object" || typeof entry.manifest.id !== "string" || typeof entry.manifest.name !== "string") continue;
      if (addons.some((item) => item.origin === entry.origin)) continue;
      addons.push({ origin: entry.origin.slice(0, 300), manifest: entry.manifest, enabled: !!entry.enabled });
    }
  }
  return { saved: strings(v.saved), favorites, collections, addons, hidden: strings(v.hidden), progress, providers, error: false };
}
export function persistGuest(guest: Guest) {
  const clean = normalizeGuest(guest);
  const value = JSON.stringify(clean);
  // Only non-secret guest IDs, shelf visibility and local playback checkpoints bridge immediate reloads.
  try {
    localStorage.setItem(journal, value);
  } catch {
    /* SQLite or IndexedDB may still work */
  }
  writes = writes
    .catch(() => {})
    .then(async () => {
      await local("guest", value);
      if (localStorage.getItem(journal) === value)
        localStorage.removeItem(journal);
    });
  return writes;
}
export async function loadGuest(): Promise<Guest> {
  const empty: Guest = { saved: [], favorites: [], collections: [], addons: [], hidden: [], progress: {}, providers: defaultGuestProviders, error: true };
  try {
    const pending = localStorage.getItem(journal);
    if (pending) {
      const guest = normalizeGuest(JSON.parse(pending));
      await persistGuest(guest);
      return guest;
    }
    const stored = await local("guest");
    if (stored) return normalizeGuest(JSON.parse(stored));
    const old = localStorage.getItem(oldKey);
    if (!old) return { ...empty, error: false };
    const guest = normalizeGuest(JSON.parse(old));
    await persistGuest(guest);
    localStorage.removeItem(oldKey);
    return guest;
  } catch {
    try {
      return {
        ...normalizeGuest(
          JSON.parse(localStorage.getItem(journal) ?? localStorage.getItem(oldKey) ?? "{}"),
        ),
        error: true,
      };
    } catch {
      return empty;
    }
  }
}

type State = {
  cursor: number;
  entries: Record<string, Entry>;
  pending: Change[];
};
function accountPrefix(api: Accounts, account: string) {
  return "profile:" + api.origin + ":" + account + ":";
}
export async function purgeAccount(api: Accounts, account: string) {
  const prefix = accountPrefix(api, account);
  const database = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction("local", "readwrite");
    tx.objectStore("local").delete(
      IDBKeyRange.bound(prefix, prefix + "\uffff"),
    );
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
function projectProfileView(state: State) {
  const saved = new Set<string>();
  const favorites = new Set<string>();
  const collections = new Map<string, LocalCollection>();
  let prefs = defaults;
  const history = new Map<string, Progress>();
  for (const entry of Object.values(state.entries)) {
    if (entry.kind === "watchlist" && entry.value) saved.add(entry.item);
    if (entry.kind === "favorite" && entry.value) favorites.add(entry.item);
    if (entry.kind === "collection" && entry.value && typeof entry.value === "object" && "name" in entry.value) {
      const value = entry.value as { name: string; items: string[] };
      collections.set(entry.item, { id: entry.item, name: value.name, items: Array.isArray(value.items) ? value.items : [] });
    }
    if (entry.kind === "preferences" && entry.value)
      prefs = entry.value as Preferences;
    if (entry.kind === "progress" && entry.value)
      history.set(entry.item, entry.value as Progress);
  }
  for (const m of state.pending) {
    if (m.kind === "watchlist") {
      if (m.delete) saved.delete(m.item);
      else saved.add(m.item);
    }
    if (m.kind === "favorite") {
      if (m.delete) favorites.delete(m.item);
      else favorites.add(m.item);
    }
    if (m.kind === "collection") {
      if (m.delete) collections.delete(m.item);
      else if (m.collection) collections.set(m.item, { id: m.item, name: m.collection.name, items: m.collection.items });
    }
    if (m.preferences) prefs = m.preferences;
    if (m.kind === "progress" && m.delete) history.delete(m.item);
  }
  return {
    saved: [...saved],
    favorites: [...favorites],
    collections: [...collections.values()],
    hidden: prefs.hidden ?? [],
    prefs,
    history,
    error: false,
  };
}

export class ProfileStore {
  private state: State = { cursor: 0, entries: {}, pending: [] };
  private chain = Promise.resolve();
  private storageKey: string;
  private stopped = false;
  private projected?: ReturnType<typeof projectProfileView>;
  constructor(
    private client: Accounts,
    account: string,
    public profile: string,
  ) {
    this.storageKey = accountPrefix(client, account) + profile;
  }
  async start() {
    // Never display an old local snapshot before the API authorizes this session.
    const data = await local(this.storageKey);
    if (data) { this.state = JSON.parse(data); this.projected = undefined; }
    await this.download();
  }
  stop() {
    this.stopped = true;
  }
  async forget() {
    this.stop();
    await this.chain;
    const database = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("local", "readwrite");
      tx.objectStore("local").delete(this.storageKey);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
  private save() {
    if (this.stopped) return;
    return local(this.storageKey, JSON.stringify(this.state));
  }
  private async download() {
    for (;;) {
      if (this.stopped) throw Error("closed");
      const page = await this.client.pull(this.profile, this.state.cursor);
      for (const entry of page.entries)
        this.state.entries[entry.kind + ":" + entry.item] = entry;
      this.state.cursor = page.cursor;
      if (page.entries.length) this.projected = undefined;
      await this.save();
      if (!page.more) return;
    }
  }
  get view() {
    return this.projected ??= projectProfileView(this.state);
  }
  get queued() {
    return this.state.pending.length;
  }
  async importGuest(guest: Guest) {
    for (const item of guest.saved) {
      if (!this.view.saved.includes(item)) await this.run({ kind: "watchlist", item });
    }
    for (const [item, p] of Object.entries(guest.progress)) {
      // Existing history and tombstones take precedence over a guest snapshot.
      if (!this.state.entries["progress:" + item] && !this.view.history.has(item) && p.duration > 0)
        await this.run({ kind: "progress", item, position: p.position, duration: p.duration, completed: p.completed });
    }
  }
  run(change?: Omit<Change, "key" | "base">, discard = false) {
    const job = this.chain.then(async () => {
      if (this.stopped) return;
      if (discard) {
        this.state.pending = [];
        this.projected = undefined;
        await this.save();
      }
      if (change) {
        if (this.queued >= 128) throw Error("queue full");
        if (
          this.state.pending.some(
            (p) => p.kind === change.kind && p.item === change.item,
          )
        )
          throw Error("pending change");
        const base =
          this.state.entries[change.kind + ":" + change.item]?.revision ?? 0;
        this.state.pending.push({ ...change, base, key: crypto.randomUUID() });
        this.projected = undefined;
        await this.save();
      }
      while (this.queued && !this.stopped) {
        const batch = this.state.pending.slice(0, 32);
        await this.client.push(this.profile, batch);
        await this.download();
        this.state.pending.splice(0, batch.length);
        this.projected = undefined;
        await this.save();
      }
      if (!change) await this.download();
    });
    this.chain = job.catch(() => {});
    return job;
  }
}
