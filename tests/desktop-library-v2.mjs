import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const media = (id, name, extra = {}) => ({
  id: `tmdb:movie:${id}`, Name: name, Date: String(2000 + (id % 25)) + "-01-01", Language: "en", Overview: "Deterministic library fixture.",
  Rating: 8.1, Runtime: 110, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 120, Votes: 400, ...extra,
});
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  const entries = [
    { kind: "watchlist", item: "tmdb:movie:5", value: { name: "Saved Horizon" }, revision: 1, updated: "2027-01-01T10:00:00Z" },
    { kind: "watchlist", item: "tmdb:movie:6", value: { name: "Saved Signal" }, revision: 2, updated: "2027-01-01T10:01:00Z" },
    { kind: "favorite", item: "tmdb:movie:7", value: { name: "Favorite Star" }, revision: 2, updated: "2027-01-01T10:02:00Z" },
    { kind: "favorite", item: "tmdb:movie:8", value: { name: "Favorite Moon" }, revision: 3, updated: "2027-01-01T10:03:00Z" },
    { kind: "progress", item: "tmdb:movie:9", value: { name: "Halfway Film", position: 60, duration: 120, completed: false }, revision: 4, updated: "2027-01-01T10:04:00Z" },
    { kind: "progress", item: "tmdb:movie:10", value: { name: "Finished Film", position: 120, duration: 120, completed: true }, revision: 4, updated: "2027-01-01T10:05:00Z" },
  ];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, headers: { "content-type": "image/svg+xml", "access-control-allow-origin": "*" }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="100%" height="100%" fill="#394067"/></svg>' });
    if (url.hostname !== "api.test") return route.abort();
    const path = url.pathname;
    const method = route.request().method();
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    if (path === "/v1/login" || path === "/v1/register") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (path === "/v1/profiles" || path === "/v1/profiles/") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false }] });
    if (path === "/v1/profiles/p1/community") return route.fulfill({ json: [] });
    if (path === "/v1/profiles/p1/sessions" || path === "/v1/sessions") return route.fulfill({ json: [] });
    if (path === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries, cursor: entries.length, more: false } });
    if (path === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Library Hero"), heroReason: { key: "recommended" }, featured: [media(1, "Library Hero")], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p1/notifications") return route.fulfill({ json: { notifications: [], unread: 0, preferences: { enabled: true, newEpisodes: true, upcomingMovies: true, quietStart: null, quietEnd: null, utcOffsetMinutes: 0 }, quiet: false, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
    if (path === "/v1/profiles/p1/calendar") return route.fulfill({ json: { from: "2027-01-01", to: "2027-01-02", events: [], profileRevision: 1, generatedAt: new Date().toISOString() } });
    if (path === "/v1/profiles/p1/discovery") {
      const numeric = Number(String(body?.id ?? "0").replace(/\D/g, "")) || 0;
      return route.fulfill({ json: { Items: [media(numeric, body?.feed === "details" ? `Library Title ${numeric}` : "Catalog Title")], More: false } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  const sidebar = page.locator(".mv-sidebar");
  await sidebar.getByRole("button", { name: "My Library", exact: true }).click();
  await page.getByRole("heading", { name: "Your library", exact: true }).waitFor();
  await page.getByText("Synced to Alex", { exact: true }).waitFor();
  assert.equal(await page.locator(".mv-library-stat").count(), 4);
  await page.getByRole("button", { name: /Open continue watching section, 1 in progress/ }).click();
  await page.getByText("Library Title 9", { exact: true }).first().waitFor();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await page.getByLabel("Search history").fill("Finished");
  await page.getByText("Library Title 10", { exact: true }).waitFor();
  assert.equal(await page.getByText("Library Title 9", { exact: true }).count(), 0, "history search filters rows");
  await page.getByLabel("Search history").fill("");
  await page.getByRole("button", { name: "In progress", exact: true }).click();
  await page.getByText("Library Title 9", { exact: true }).waitFor();
  assert.equal(await page.getByText("Library Title 10", { exact: true }).count(), 0, "status filter isolates in-progress history");
  await page.getByRole("tab", { name: /Favorites/ }).click();
  await page.getByLabel("Search favorites").fill("8");
  await page.getByText("Library Title 8", { exact: true }).waitFor();
  assert.equal(await page.getByText("Library Title 7", { exact: true }).count(), 0, "favorite search filters posters");
  await page.getByLabel("Search favorites").fill("");
  if (shots) await page.screenshot({ path: resolve(shots, "library.png"), fullPage: false });
  assert.deepEqual(errors, []);
  console.log("Personal library overview, stats, favorite search and history filters passed");
} finally {
  await browser.close();
}
