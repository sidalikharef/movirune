import type { Browse, MediaRecord } from "@movirune/api-client";

export type DiscoveryData = { Items: MediaRecord[]; More: boolean };
type DiscoveryClient = {
  discovery(profile: string, query: Browse, signal: AbortSignal): Promise<DiscoveryData>;
  publicDiscovery(query: Browse, signal?: AbortSignal): Promise<DiscoveryData>;
};
type Cached = { expires: number; data: DiscoveryData };
type Pending = { controller: AbortController; promise: Promise<DiscoveryData>; subscribers: number };
type Scope = { cache: Map<string, Cached>; pending: Map<string, Pending> };
const TTL = 10 * 60_000;
const LIMIT = 64;
const scopes = new WeakMap<DiscoveryClient, Scope>();

function scope(client: DiscoveryClient): Scope {
  let value = scopes.get(client);
  if (!value) {
    value = { cache: new Map(), pending: new Map() };
    scopes.set(client, value);
  }
  return value;
}

/** A canonical, account-client- and profile-scoped request identity. */
export function discoveryKey(profile: string | undefined, query: Browse): string {
  return JSON.stringify([profile ?? null, Object.entries(query).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))]);
}

export function cachedDiscovery(client: DiscoveryClient, profile: string | undefined, query: Browse): DiscoveryData | undefined {
  const { cache } = scope(client);
  const key = discoveryKey(profile, query);
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  // LRU rather than evicting every cached shelf when one more is opened.
  cache.delete(key);
  cache.set(key, hit);
  return hit.data;
}

function abortError(): DOMException {
  return new DOMException("Discovery request aborted", "AbortError");
}

/**
 * Concurrent consumers (hero, rail, library, continue watching) share one
 * request. Cancelling a consumer never cancels another consumer's request.
 * Cache data is only held in memory and scoped to the existing Accounts object
 * and exact profile + query. Failed/aborted requests are never cached.
 */
export function requestDiscovery(client: DiscoveryClient, profile: string | undefined, query: Browse, signal: AbortSignal): Promise<DiscoveryData> {
  if (signal.aborted) return Promise.reject(abortError());
  const cached = cachedDiscovery(client, profile, query);
  if (cached) return Promise.resolve(cached);
  const { cache, pending } = scope(client);
  const key = discoveryKey(profile, query);
  let entry = pending.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    const current: Pending = { controller, subscribers: 0, promise: Promise.resolve().then(() => {
      if (controller.signal.aborted) throw abortError();
      return profile ? client.discovery(profile, query, controller.signal) : client.publicDiscovery(query, controller.signal);
    }).then(data => {
      if (!controller.signal.aborted) {
        cache.delete(key);
        cache.set(key, { data, expires: Date.now() + TTL });
        while (cache.size > LIMIT) cache.delete(cache.keys().next().value!);
      }
      return data;
    }).finally(() => {
      if (pending.get(key) === current) pending.delete(key);
    }) };
    pending.set(key, current);
    entry = current;
  }
  const current = entry;
  current.subscribers++;
  return new Promise<DiscoveryData>((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return false;
      done = true;
      signal.removeEventListener("abort", abort);
      current.subscribers--;
      return true;
    };
    const abort = () => {
      if (!finish()) return;
      if (!current.subscribers && pending.get(key) === current) {
        pending.delete(key);
        current.controller.abort();
      }
      reject(abortError());
    };
    signal.addEventListener("abort", abort, { once: true });
    current.promise.then(
      value => { if (finish()) resolve(value); },
      reason => { if (finish()) reject(reason); },
    );
    if (signal.aborted) abort();
  });
}
