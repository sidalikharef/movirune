import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const media = (id, name) => ({
  id: `tmdb:movie:${id}`, Name: name, Date: "2024-01-01", Language: "en", Overview: "Deterministic statistics fixture.",
  Rating: 8.1, Runtime: 110, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Drama", "Science Fiction"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 120, Votes: 400,
});
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  let activityEnabled = true;
  let activityCleared = false;
  let preferenceWrites = 0;
  const entries = [
    { kind: "watchlist", item: "tmdb:movie:5", value: { name: "Saved Horizon" }, revision: 1, updated: "2027-01-01T10:00:00Z" },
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
    if (path === "/v1/login") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (path === "/v1/profiles" || path === "/v1/profiles/") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false }] });
    if (path === "/v1/sessions") return route.fulfill({ json: [] });
    if (path === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries, cursor: entries.length, more: false } });
    if (path === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Statistics Hero"), heroReason: { key: "recommended" }, featured: [media(1, "Statistics Hero")], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p1/notifications") return route.fulfill({ json: { notifications: [], unread: 0, preferences: { enabled: true, newEpisodes: true, upcomingMovies: true, quietStart: null, quietEnd: null, utcOffsetMinutes: 0 }, quiet: false, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
    if (path === "/v1/profiles/p1/calendar") return route.fulfill({ json: { from: "2027-01-01", to: "2027-01-02", events: [], profileRevision: 1, generatedAt: new Date().toISOString() } });
    if (path === "/v1/profiles/p1/activity/summary") return route.fulfill({ json: { totalSeconds: activityCleared ? 0 : 3600, weekSeconds: 900, monthSeconds: 1800, yearSeconds: 3600, sessions: activityCleared ? 0 : 3, completedSessions: activityCleared ? 0 : 1, yearSessions: activityCleared ? 0 : 3, yearCompletedSessions: activityCleared ? 0 : 1, streakDays: activityCleared ? 0 : 1, currentStreakDays: activityCleared ? 0 : 1, months: activityCleared ? [] : [{ month: new Date().getFullYear() + "-01", seconds: 3600 }], items: activityCleared ? [] : [{ item: "tmdb:movie:9", mediaKind: "movie", seconds: 3600, weekSeconds: 900, monthSeconds: 1800, yearSeconds: 3600, yearCompletedSessions: 1, completedSessions: 1, latestStartedAt: new Date().toISOString() }], collectionEnabled: activityEnabled, legacyIncluded: false, timezoneOffsetMinutes: -60, generatedAt: new Date().toISOString() } });
    if (path === "/v1/profiles/p1/activity/preferences" && method === "GET") return route.fulfill({ json: { enabled: activityEnabled } });
    if (path === "/v1/profiles/p1/activity/preferences" && method === "PUT") { activityEnabled = Boolean(body?.enabled); preferenceWrites += 1; return route.fulfill({ json: { enabled: activityEnabled } }); }
    if (path === "/v1/profiles/p1/activity" && method === "DELETE") { activityCleared = true; return route.fulfill({ json: { ok: true, deleted: 3 } }); }
    if (path === "/v1/profiles/p1/discovery") {
      const numeric = Number(String(body?.id ?? "0").replace(/\D/g, "")) || 0;
      return route.fulfill({ json: { Items: [media(numeric, `Library Title ${numeric}`)], More: false } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.locator(".mv-sidebar").getByRole("button", { name: "My Library", exact: true }).click();
  await page.getByRole("tab", { name: "Statistics", exact: true }).click();
  await page.getByRole("heading", { name: "1h 0m verified this year", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Verified playback activity", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Your year in cinema", exact: true }).waitFor();
  await page.getByText("January " + new Date().getFullYear(), { exact: true }).waitFor();
  const [wrappedDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export Wrapped JSON", exact: true }).click(),
  ]);
  const exported = JSON.parse(await readFile(await wrappedDownload.path(), "utf8"));
  assert.equal(exported.schema, "movirune-wrapped-v2");
  assert.equal(exported.verifiedActivity.yearSeconds, 3600);
  assert.equal(exported.verifiedActivity.legacyIncluded, false);
  assert.equal(exported.legacyEstimates.incompleteHistory, true);
  await page.getByText("Tracked watch time", { exact: true }).waitFor();
  await page.getByText("3m", { exact: true }).first().waitFor();
  await page.getByText("2", { exact: true }).first().waitFor();
  await page.getByText("Top genres", { exact: true }).waitFor();
  await page.getByText("Drama", { exact: true }).waitFor();
  await page.getByText("Library Title 10", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Library Title 10/ }).click();
  await page.getByRole("heading", { name: "Library Title 10", exact: true }).first().waitFor();
  await page.locator(".mv-sidebar").getByRole("button", { name: "My Library", exact: true }).click();
  await page.getByRole("tab", { name: "Statistics", exact: true }).click();
  if (shots) await page.screenshot({ path: resolve(shots, "statistics.png"), fullPage: false });
  await page.locator(".mv-sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  const preferencesLoaded = page.waitForResponse((response) => response.url().endsWith("/activity/preferences") && response.request().method() === "GET");
  await page.getByRole("button", { name: "Privacy", exact: true }).click();
  await preferencesLoaded;
  const toggle = page.getByLabel("Collect verified playback activity for this profile");
  await toggle.waitFor();
  await page.waitForTimeout(100);
  assert.equal(await toggle.isChecked(), true, "privacy toggle loaded enabled state");
  const preferenceSaved = page.waitForResponse((response) => response.url().endsWith("/activity/preferences") && response.request().method() === "PUT");
  await toggle.click();
  await preferenceSaved;
  await page.waitForTimeout(50);
  assert.equal(await toggle.isChecked(), false, "privacy toggle persisted disabled state");
  assert.equal(preferenceWrites, 1, "privacy preference persisted");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete verified viewing activity", exact: true }).click();
  await page.waitForTimeout(150);
  assert.equal(activityCleared, true, "verified activity delete called");
  assert.deepEqual(errors, []);
  console.log("Library statistics, wrapped summary, genre bars and recent completions passed");
} finally {
  await browser.close();
}
