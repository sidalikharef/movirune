import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const media = (id, name, extra = {}) => ({
  id: `tmdb:movie:${id}`, Name: name, Date: "2024-03-01", Language: "en", Overview: "A deterministic metadata fixture for Nights and franchise checks.",
  Rating: 8.0, Runtime: 104, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Comedy", "Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 180, Votes: 400, ...extra,
});
const sagaParts = [media(551, "Night Movie 551", { Date: "2020-01-01" }), media(552, "Night Movie 552", { Date: "2022-01-01" }), media(550, "Orbit", { Date: "2024-01-01", Collection: { id: 55, name: "Test Saga", poster: "/saga.jpg", backdrop: "/sagab.jpg" } })];
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const nightRequests = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, headers: { "content-type": "image/svg+xml", "access-control-allow-origin": "*" }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="100%" height="100%" fill="#782f4a"/><circle cx="170" cy="170" r="130" fill="#2f5f9c"/></svg>' });
    if (url.hostname !== "api.test") return route.abort();
    const pathname = url.pathname;
    const method = route.request().method();
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    if (pathname === "/v1/login" || pathname === "/v1/register") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (pathname === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (pathname === "/v1/profiles" || pathname === "/v1/profiles/") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false }] });
    if (pathname === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries: [], cursor: 0, more: false } });
    if (pathname === "/v1/profiles/p1/community") return route.fulfill({ json: [] });
    if (pathname === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(550, "Orbit"), heroReason: { key: "recommended" }, featured: [media(550, "Orbit")], shelves: [], coldStart: false } });
    }
    if (pathname === "/v1/profiles/p1/nights" && method === "POST") {
      nightRequests.push({ body, language: url.searchParams.get("language"), locale: url.searchParams.get("locale") });
      if (body.maxRuntime === 30 && !body.allowRelaxTime) return route.fulfill({ json: { suggestions: [], reasons: {}, criteria: { context: body.context, limit: body.limit, maxRuntime: 30 }, relaxed: false, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      const suggestions = body.allowRelaxTime ? [media(553, "Relaxed Night Pick", { Runtime: 108 })] : body.exclude?.includes("tmdb:movie:551") ? [media(552, "Night Movie 552"), media(553, "Night Movie 553")] : [media(551, "Night Movie 551", { Runtime: 96 }), media(552, "Night Movie 552")];
      const reasons = Object.fromEntries(suggestions.map((item, index) => [item.id, index === 0 ? { key: "night_mood", value: "Feel Good" } : { key: "night_time", value: String(item.Runtime) }]));
      return route.fulfill({ json: { suggestions, reasons, criteria: { mood: body.mood, moodTitle: "Feel Good", genre: body.genre, genreLabel: "Comedy", originalLanguage: body.originalLanguage, maxRuntime: body.maxRuntime, context: body.context, limit: body.limit }, relaxed: Boolean(body.allowRelaxTime), relaxedReason: body.allowRelaxTime ? "time" : undefined, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
    }
    if (pathname === "/v1/profiles/p1/franchise/55") return route.fulfill({ json: { id: "tmdb:collection:55", name: "Test Saga", order: "release", parts: sagaParts, generatedAt: new Date().toISOString() } });
    if (pathname === "/v1/profiles/p1/discovery") {
      if (body?.feed === "details") {
        const found = sagaParts.find((item) => item.id === `tmdb:movie:${body.id}`) ?? media(Number(body.id), "Orbit", { Collection: { id: 55, name: "Test Saga", poster: "/saga.jpg", backdrop: "/sagab.jpg" } });
        return route.fulfill({ json: { Items: [{ ...found, Collection: found.Collection ?? { id: 55, name: "Test Saga" } }], More: false } });
      }
      if (body?.feed === "search") return route.fulfill({ json: { Items: [], More: false } });
      return route.fulfill({ json: { Items: [media(550, "Orbit")], More: false } });
    }
    if (pathname === "/v1/public/person-search") return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.getByRole("button", { name: "More Details", exact: true }).waitFor();
  await page.locator(".mv-nights-banner").waitFor();
  if (shots) await page.screenshot({ path: resolve(shots, "home-nights-banner.png") });
  await page.locator(".mv-nights-banner").getByRole("button", { name: "Surprise Me", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Movirune Nights" });
  await dialog.waitFor();
  await dialog.getByLabel("Mood").selectOption("feel-good");
  await dialog.getByLabel("Genre").selectOption("35");
  await dialog.getByLabel("Language").selectOption("en");
  await dialog.getByLabel("Available time (minutes)").fill("120");
  await dialog.getByRole("button", { name: "Together", exact: true }).click();
  await dialog.getByRole("button", { name: "Find Tonight's Movie", exact: true }).click();
  await dialog.getByRole("heading", { name: "Night Movie 551", exact: true }).waitFor();
  assert.ok(nightRequests.length >= 1);
  const firstRequest = nightRequests[0];
  assert.equal(firstRequest.body.mood, "feel-good");
  assert.equal(firstRequest.body.genre, 35);
  assert.equal(firstRequest.body.originalLanguage, "en");
  assert.equal(firstRequest.body.maxRuntime, 120);
  assert.equal(firstRequest.body.context, "together");
  assert.equal(firstRequest.body.limit, 5);
  assert.equal(firstRequest.language, "en");
  assert.equal(firstRequest.locale, "en");
  await dialog.getByText("Matches your Feel Good mood").waitFor();
  if (shots) await page.screenshot({ path: resolve(shots, "nights-dialog.png") });
  await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
  await dialog.getByRole("heading", { name: "Night Movie 552", exact: true }).waitFor();
  assert.ok(nightRequests.at(-1).body.exclude.includes("tmdb:movie:551"), "reroll excludes already-shown titles");
  await dialog.getByLabel("Available time (minutes)").fill("30");
  await dialog.getByRole("button", { name: "Find Tonight's Movie", exact: true }).click();
  await dialog.getByRole("button", { name: "Relax the time window", exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Relax the time window", exact: true }).click();
  await dialog.getByRole("heading", { name: "Relaxed Night Pick", exact: true }).waitFor();
  assert.equal(nightRequests.at(-1).body.allowRelaxTime, true);
  await dialog.getByText("Time window relaxed to show options.", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.getByRole("button", { name: "More Details", exact: true }).click();
  await page.locator(".mv-detail-hero").waitFor();
  await page.getByRole("heading", { name: "Test Saga · Release order", exact: true }).waitFor();
  const franchiseTitles = await page.locator(".mv-franchise-item b").allTextContents();
  assert.deepEqual(franchiseTitles, ["Night Movie 551", "Night Movie 552", "Orbit"]);
  assert.match(await page.locator(".mv-franchise-item.current").innerText(), /current/i, "current franchise release is marked");
  if (shots) await page.screenshot({ path: resolve(shots, "details-franchise.png") });
  assert.deepEqual(errors, []);
  console.log("Desktop Nights and franchise detail checks passed");
} finally {
  await browser.close();
}
