import { test } from "node:test";
import assert from "node:assert/strict";
import { Accounts, type Browse, type MediaRecord } from "../packages/api-client/accounts";
import { cachedDiscovery, discoveryKey, requestDiscovery } from "../apps/desktop/src/discoveryBroker";
import { railEdges, railStep, railTarget } from "../apps/desktop/src/railMotion";
import { ProfileStore } from "../apps/desktop/src/local";

const query: Browse = { kind: "movie", feed: "trending", page: 1, language: "en" };
const sample = { Items: [{ id: "synthetic:1", Name: "Fixture title" } as MediaRecord], More: false };

test("discovery coalesces identical requests and a cancelled subscriber does not cancel peers", async () => {
  let calls = 0, resolve!: (value: typeof sample) => void, upstream!: AbortSignal;
  const client = {
    discovery: (_profile: string, _query: Browse, signal: AbortSignal) => client.publicDiscovery(query, signal),
    publicDiscovery: (_query: Browse, signal?: AbortSignal) => {
      calls++;
      upstream = signal!;
      return new Promise<typeof sample>(r => { resolve = r; });
    },
  };
  const a = new AbortController(), b = new AbortController();
  const first = requestDiscovery(client, "profile", query, a.signal);
  const second = requestDiscovery(client, "profile", { page: 1, language: "en", kind: "movie", feed: "trending" }, b.signal);
  await Promise.resolve();
  assert.equal(calls, 1);
  const cancelled = assert.rejects(first, { name: "AbortError" });
  a.abort();
  await cancelled;
  assert.equal(upstream.aborted, false);
  resolve(sample);
  assert.equal(await second, sample);
  assert.equal(cachedDiscovery(client, "profile", query), sample);
  assert.equal(await requestDiscovery(client, "profile", query, new AbortController().signal), sample);
  assert.equal(calls, 1);
  assert.equal(cachedDiscovery(client, "other-profile", query), undefined);
  assert.equal(cachedDiscovery(client, undefined, query), undefined);
  assert.notEqual(discoveryKey("profile", query), discoveryKey("profile", { ...query, language: "ar" }));
});

test("all subscribers cancelling aborts upstream and a fresh request can retry; failures are not cached", async () => {
  let calls = 0, aborted = 0;
  const client = {
    discovery: (_profile: string, q: Browse, signal: AbortSignal) => client.publicDiscovery(q, signal),
    publicDiscovery: (_query: Browse, signal?: AbortSignal) => {
      calls++;
      if (calls === 2) return Promise.reject(new Error("fixture failure"));
      if (calls === 3) return Promise.resolve(sample);
      return new Promise<typeof sample>((_, reject) => signal!.addEventListener("abort", () => {
        aborted++;
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true }));
    },
  };
  const controller = new AbortController();
  const request = requestDiscovery(client, undefined, query, controller.signal);
  await Promise.resolve();
  const rejected = assert.rejects(request, { name: "AbortError" });
  controller.abort();
  await rejected;
  assert.equal(aborted, 1);
  await assert.rejects(requestDiscovery(client, undefined, query, new AbortController().signal), /fixture failure/);
  assert.equal(cachedDiscovery(client, undefined, query), undefined);
  assert.equal(await requestDiscovery(client, undefined, query, new AbortController().signal), sample);
  assert.equal(calls, 3);
});

test("rail edges are logical in LTR and negative RTL; page steps always advance a full card", () => {
  assert.deepEqual(railEdges(0, 400, 1000), { start: true, end: false });
  assert.deepEqual(railEdges(-600, 400, 1000), { start: false, end: true });
  assert.deepEqual(railEdges(300, 400, 1000), { start: false, end: false });
  assert.deepEqual(railEdges(0, 1000, 400), { start: true, end: true });
  assert.equal(railStep(160, 16, 370), 352);
  assert.equal(railStep(160, 16, 100), 176);
});

test("unchanged profile projection reuses its references without sharing across profiles", () => {
  const api = new Accounts("https://api.test");
  const a = new ProfileStore(api,"account","one");
  const b = new ProfileStore(api,"account","two");
  assert.equal(a.view,a.view);
  assert.equal(a.view.history,a.view.history);
  assert.notEqual(a.view,b.view);
  assert.notEqual(a.view.history,b.view.history);
});

test("rapid rail clicks queue against the requested endpoint and clamp in both directions", () => {
  for (const rtl of [false, true]) {
    const sign = rtl ? -1 : 1;
    const first = railTarget(0, undefined, 1, 352, 900, rtl);
    assert.equal(first, sign * 352);
    assert.equal(railTarget(sign * 30, first, 1, 352, 900, rtl), sign * 704);
    assert.equal(Math.abs(railTarget(sign * 30, first, -1, 352, 900, rtl)), 0);
    assert.equal(railTarget(sign * 600, sign * 704, 1, 352, 900, rtl), sign * 900);
  }
});
