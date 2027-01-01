import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const label = process.env.MOVIRUNE_LABEL || "current";
const runs = Number(process.env.MOVIRUNE_RUNS || 3);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const media = (id, name, kind = "movie", extra = {}) => ({
  id: `tmdb:${kind}:${id}`, Name: name, Date: "2025-02-01", Language: "en", Overview: "A deterministic metadata fixture for performance measurement.",
  Rating: 8.1, Runtime: 112, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 180, Votes: 400, ...extra,
});
const shelf = (id, titleKey, title, type, items) => ({ id, titleKey, title, type, items, pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const results = [];
try {
  for (let run = 0; run < runs; run++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const errors = [];
    let apiRequests = 0, homeRequests = 0, startedAt = 0;
    const pathCounts = {};
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "app.test") {
        const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
        return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
      }
      if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#2d2345"/></svg>' });
      if (url.hostname !== "api.test") return route.abort();
      const pathname = url.pathname;
      const method = route.request().method();
      const body = route.request().postData() ? route.request().postDataJSON() : null;
      if (startedAt) { apiRequests++; if (pathname.includes("/home")) homeRequests++; pathCounts[pathname + (url.search || "")] = (pathCounts[pathname + (url.search || "")] || 0) + 1; }
      if (pathname === "/v1/login" || pathname === "/v1/register") return route.fulfill({ json: { access: "a", refresh: "r" } });
      if (pathname === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
      if (pathname === "/v1/profiles" || pathname === "/v1/profiles/") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false }] });
      if (pathname === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries: [], cursor: 0, more: false } });
      if (pathname === "/v1/profiles/p1/community") return route.fulfill({ json: [] });
      if (pathname === "/v1/profiles/p1/home") {
        if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: shelf(url.searchParams.get("shelf"), "home.shelf.recommended", "Recommended for You", "recommendation", [media(1, "Orbit"), media(2, "Nova"), media(3, "Drift")]), profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
        return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Orbit"), heroReason: { key: "recommended" }, featured: [media(1, "Orbit")], shelves: [
          { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation" },
          { id: "trending-today", titleKey: "home.shelf.trendingToday", title: "Trending Today", type: "list" },
          { id: "popular-week", titleKey: "home.shelf.popularWeek", title: "Popular This Week", type: "list" },
        ], coldStart: false } });
      }
      if (pathname === "/v1/profiles/p1/discover/collections") return route.fulfill({ json: { collections: [{ id: "best-1990s", titleKey: "discover.collection.best1990s", title: "Best of the 1990s", query: { kind: "movie", feed: "filter", from: "1990-01-01", to: "1999-12-31" } }], moods: [{ id: "feel-good", titleKey: "discover.mood.feelGood", title: "Feel Good", query: { kind: "movie", feed: "filter", genre: 35 } }], profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      if (pathname === "/v1/profiles/p1/discovery" || pathname === "/v1/public/discovery") {
        if (body?.feed === "details") return route.fulfill({ json: { Items: [media(Number(body.id), "Orbit")], More: false } });
        await pause(35);
        return route.fulfill({ json: { Items: Array.from({ length: 12 }, (_, i) => media(100 + i, "Fixture Title " + (100 + i))), More: false } });
      }
      if (pathname.includes("person")) return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });
    const started = Date.now();
    await page.goto("https://app.test/");
    await page.locator('input[autocomplete="username"]').waitFor();
    const startupMs = Date.now() - started;
    await page.locator('input[autocomplete="username"]').fill("owner@example.org");
    await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: /Alex/ }).waitFor();
    startedAt = Date.now();
    const homeStart = Date.now();
    await page.getByRole("button", { name: /Alex/ }).click();
    await page.locator(".mv-hero .mv-btn").first().waitFor();
    const homeReadyMs = Date.now() - homeStart;
    await page.locator(".mv-poster-open").first().waitFor({ timeout: 10000 }).catch(() => undefined);
    const firstShelfMs = Date.now() - homeStart;
    await pause(400);
    const homeReadyRequests = apiRequests;
    const homeEndpointRequests = homeRequests;
    const perfMetrics = await cdp.send("Performance.getMetrics");
    const heapAfterHome = Math.round((perfMetrics.metrics.find((metric) => metric.name === "JSHeapUsedSize")?.value ?? 0));
    const main = page.locator("#movirune-main");
    await page.evaluate(() => { window.__frames = []; let last = 0; const sample = (t) => { if (last) window.__frames.push(t - last); last = t; if (window.__frames.length < 200) requestAnimationFrame(sample); }; requestAnimationFrame(sample); });
    for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? 160 : -160); await pause(20); }
    await pause(120);
    const frames = await page.evaluate(() => { const values = window.__frames.slice().sort((a, b) => a - b); return { count: values.length, p95: values.length ? values[Math.floor(values.length * 0.95)] : 0, max: values.at(-1) ?? 0 }; });
    await main.evaluate((node) => node.scrollTo(0, 0));
    const discoverStart = Date.now();
    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await page.locator(".mv-discover-page").waitFor({ timeout: 10000 });
    const discoverShellMs = Date.now() - discoverStart;
    if (await page.locator(".mv-smart-results").count()) {
      await page.locator(".mv-smart-results").scrollIntoViewIfNeeded();
      await pause(120);
      const resultsStart = Date.now();
      await page.locator(".mv-discover-page .mv-poster-open").first().waitFor({ timeout: 10000 }).catch(() => undefined);
      var discoverResultsMs = Date.now() - resultsStart;
    } else {
      await page.locator(".mv-discover-page .mv-poster-open").first().waitFor({ timeout: 10000 }).catch(() => undefined);
      var discoverResultsMs = Date.now() - discoverStart;
    }
    const discoverReadyMs = Date.now() - discoverStart;
    assert.deepEqual(errors, []);
    if (process.env.MOVIRUNE_DEBUG) console.log("PATHS", JSON.stringify(pathCounts)); results.push({ startupMs, homeReadyMs, firstShelfMs, homeReadyRequests, homeEndpointRequests, heapAfterHome, scrollP95: Math.round(frames.p95 * 10) / 10, scrollMax: Math.round(frames.max * 10) / 10, scrollFrames: frames.count, discoverShellMs, discoverResultsMs, discoverReadyMs, totalApiRequests: apiRequests });
    await context.close();
  }
  const median = (key) => { const values = results.map((row) => row[key]).filter((value) => typeof value === "number").sort((a, b) => a - b); return values[Math.floor(values.length / 2)] ?? null; };
  console.log(JSON.stringify({ label, runs, median: { startupMs: median("startupMs"), homeReadyMs: median("homeReadyMs"), firstShelfMs: median("firstShelfMs"), homeReadyRequests: median("homeReadyRequests"), homeEndpointRequests: median("homeEndpointRequests"), heapAfterHome: median("heapAfterHome"), scrollP95: median("scrollP95"), scrollMax: median("scrollMax"), discoverShellMs: median("discoverShellMs"), discoverResultsMs: median("discoverResultsMs"), discoverReadyMs: median("discoverReadyMs"), totalApiRequests: median("totalApiRequests") }, results }, null, 2));
} finally {
  await browser.close();
}
