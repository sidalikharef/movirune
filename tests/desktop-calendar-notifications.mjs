import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const pad = (value) => String(value).padStart(2, "0");
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (date, days) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };
const today = new Date();
const todayKey = dateKey(today);
const tomorrowKey = dateKey(addDays(today, 1));
const nextWeekKey = dateKey(addDays(today, 8));
const media = (id, name, extra = {}) => ({
  id: `tmdb:tv:${id}`, Name: name, Date: "2025-01-01", Language: "en", Overview: "A deterministic calendar fixture.",
  Rating: 8.4, Runtime: 48, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 200, Votes: 500, ...extra,
});
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const preferenceWrites = [];
  const actionWrites = [];
  let readAllCalled = false;
  let dismissed = false;
  let preferences = { enabled: true, newEpisodes: true, upcomingMovies: true, quietStart: null, quietEnd: null, utcOffsetMinutes: 0 };
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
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
    if (path === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries: [], cursor: 0, more: false } });
    if (path === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Home Hero"), heroReason: { key: "recommended" }, featured: [media(1, "Home Hero")], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p1/calendar") {
      return route.fulfill({ json: { from: url.searchParams.get("from") ?? todayKey, to: url.searchParams.get("to") ?? tomorrowKey, events: [
        { id: "episode:1", kind: "new_episode", source: "series", date: todayKey, released: false, daysRemaining: 0, media: media(200, "Signal Show"), episode: { Season: 2, Number: 1, Name: "Next Signal" } },
        { id: "episode:2", kind: "season_premiere", source: "series", date: tomorrowKey, released: false, daysRemaining: 1, media: media(201, "Other Show"), episode: { Season: 3, Number: 1, Name: "Premiere" } },
        { id: "movie:3", kind: "movie", source: "watchlist", date: nextWeekKey, released: false, daysRemaining: 8, media: media(202, "Upcoming Film") },
      ], profileRevision: 1, generatedAt: new Date().toISOString() } });
    }
    if (path === "/v1/profiles/p1/notifications/preferences" && method === "GET") return route.fulfill({ json: { preferences, revision: 1 } });
    if (path === "/v1/profiles/p1/notifications/preferences" && method === "PUT") { preferenceWrites.push(body); preferences = body; return route.fulfill({ json: { preferences, revision: 2 } }); }
    if (path === "/v1/profiles/p1/notifications/read-all" && method === "POST") { readAllCalled = true; return route.fulfill({ json: { ok: true, read: 2 } }); }
    if (path.startsWith("/v1/profiles/p1/notifications/") && method === "POST") {
      const id = path.split("/").pop();
      actionWrites.push({ id, action: body?.action });
      if (body?.action === "dismiss") dismissed = true;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/v1/profiles/p1/notifications" && method === "GET") {
      const items = [
        dismissed ? null : { id: "11111111-1111-4111-8111-111111111111", kind: "new_episode", item: "episode:tmdb:tv:200:s2:e1", mediaId: "tmdb:tv:200", releaseDate: todayKey, payload: { mediaId: "tmdb:tv:200", name: "Signal Show", mediaType: "tv", season: 2, episode: 1, episodeName: "Next Signal" }, createdAt: new Date().toISOString(), read: readAllCalled || actionWrites.some((entry) => entry.action === "read") },
        { id: "22222222-2222-4222-8222-222222222222", kind: "security", item: "device:session1", mediaId: null, releaseDate: todayKey, payload: { device: "Living room TV", session: "session1", title: "New device signed in" }, createdAt: new Date().toISOString(), read: readAllCalled },
      ].filter(Boolean);
      return route.fulfill({ json: { notifications: items, unread: items.filter((item) => !item.read).length, preferences, quiet: false, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
    }
    if (path === "/v1/profiles/p1/discovery") {
      if (body?.feed === "details") return route.fulfill({ json: { Items: [media(200, "Signal Show")], More: false } });
      return route.fulfill({ json: { Items: [media(200, "Signal Show")], More: false } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  const sidebar = page.locator(".mv-sidebar");
  await sidebar.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("heading", { name: "Calendar", exact: true }).waitFor();
  await page.locator(".mv-calendar-month").waitFor();
  await page.getByRole("button", { name: /Signal Show/ }).first().waitFor();
  assert.equal(await page.locator(".mv-calendar-cell").count(), 42);
  if (shots) await page.screenshot({ path: resolve(shots, "calendar.png"), fullPage: false });
  await page.getByRole("button", { name: "This Week", exact: true }).click();
  await page.locator(".mv-week-grid").waitFor();
  await page.getByRole("button", { name: "Upcoming", exact: true }).click();
  await page.getByText("Upcoming Film", { exact: true }).waitFor();
  await sidebar.getByRole("button", { name: "Notifications", exact: true }).click();
  await page.getByRole("heading", { name: "Notifications", exact: true }).waitFor();
  await page.getByText("Signal Show", { exact: true }).waitFor();
  await page.getByText(/unread/).waitFor();
  await page.locator(".mv-nav-badge").filter({ hasText: "2" }).waitFor();
  await page.getByRole("button", { name: "Mark read", exact: true }).first().click();
  await page.waitForTimeout(150);
  assert.ok(actionWrites.some((entry) => entry.action === "read"));
  await page.locator(".mv-nav-badge").filter({ hasText: "1" }).waitFor();
  await page.getByRole("button", { name: "Mark all read", exact: true }).click();
  await page.waitForTimeout(150);
  assert.equal(readAllCalled, true);
  assert.equal(await page.locator(".mv-nav-badge").count(), 0, "unread badge clears after mark all read");
  await page.getByRole("button", { name: "Dismiss", exact: true }).last().click();
  await page.waitForTimeout(150);
  assert.ok(dismissed);
  if (shots) await page.screenshot({ path: resolve(shots, "notifications.png"), fullPage: false });
  await page.getByRole("tab", { name: "Preferences", exact: true }).click();
  await page.getByLabel("Quiet hours").check();
  await page.getByLabel("Quiet start hour").fill("22");
  await page.getByLabel("Quiet end hour").fill("7");
  await page.getByRole("button", { name: "Save preferences", exact: true }).click();
  await page.getByText("Preferences saved.", { exact: true }).waitFor();
  assert.equal(preferenceWrites.length, 1);
  assert.equal(preferenceWrites[0].quietStart, 22);
  assert.equal(preferenceWrites[0].quietEnd, 7);
  assert.deepEqual(errors, []);
  console.log("Desktop calendar and notification center checks passed");
} finally {
  await browser.close();
}
