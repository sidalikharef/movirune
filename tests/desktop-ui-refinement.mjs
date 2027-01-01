import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const media = (id, name, extra = {}) => ({
  id: `tmdb:movie:${id}`, Name: name, Date: "2099-05-01", Language: "en", Overview: "A deliberately long synopsis used to verify that the Home hero limits copy to three readable lines while Details keeps the complete overview. It continues with additional context about the production, the characters and the world so the clamp can be measured reliably across viewport widths.",
  Rating: 8.4, Runtime: 128, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Science Fiction", "Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 200, Votes: 500, ...extra,
});
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const syncWrites = [];
  let revision = 1;
  const entries = [{
    kind: "progress", item: "tmdb:movie:500", revision: 1, updated: new Date().toISOString(),
    value: { position: 34, duration: 100, completed: false },
  }];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, headers: { "content-type": "image/svg+xml", "access-control-allow-origin": "*" }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#2d2345"/></svg>' });
    if (url.hostname !== "api.test") return route.abort();
    const path = url.pathname;
    const method = route.request().method();
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    if (path === "/v1/login" || path === "/v1/register") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (path === "/v1/profiles" || path === "/v1/profiles/") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false }] });
    if (path === "/v1/profiles/p1/community") return route.fulfill({ json: [] });
    if (path === "/v1/profiles/p1/sync" && method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      return route.fulfill({ json: { entries: entries.filter((entry) => entry.revision > after), cursor: revision, more: false } });
    }
    if (path === "/v1/profiles/p1/sync" && method === "POST") {
      syncWrites.push(body);
      const revisions = [];
      for (const change of body.changes ?? []) {
        revision += 1;
        const existing = entries.find((entry) => entry.kind === change.kind && entry.item === change.item);
        const value = change.kind === "watchlist" ? (change.delete ? null : true) : { position: change.position, duration: change.duration, completed: change.completed };
        if (existing) Object.assign(existing, { revision, value, updated: new Date().toISOString() });
        else entries.push({ kind: change.kind, item: change.item, revision, value, updated: new Date().toISOString() });
        revisions.push(revision);
      }
      return route.fulfill({ json: { revisions } });
    }
    if (path === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: revision, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: revision, locale: "en", generatedAt: new Date().toISOString(), hero: media(500, "Future Orbit"), heroReason: { key: "recommended" }, featured: [media(500, "Future Orbit")], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p1/discovery") {
      if (body?.feed === "details") return route.fulfill({ json: { Items: [media(500, "Future Orbit")], More: false } });
      return route.fulfill({ json: { Items: [media(500, "Future Orbit")], More: false } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.locator(".mv-home-hero").waitFor();
  const hero = page.locator(".mv-home-hero");
  assert.equal(await hero.getByRole("button", { name: "Watch Now", exact: false }).count(), 0, "unreleased hero is not advertised as playable");
  await hero.getByRole("button", { name: "More Details", exact: true }).waitFor();
  const clamp = await hero.locator(".mv-hero-copy p").evaluate((node) => getComputedStyle(node).webkitLineClamp);
  assert.equal(clamp, "3", "Home synopsis is limited to three lines");
  const heroMeta = await hero.locator(".mv-meta").innerText();
  assert.equal((heroMeta.match(/Film/g) ?? []).length, 1, "hero type metadata is not repeated");
  assert.equal((heroMeta.match(/2099/g) ?? []).length, 1, "hero year metadata is not repeated");
  await page.locator(".mv-continue-card").waitFor();
  assert.equal(await page.locator(".mv-continue-actions").count(), 0, "permanent continue actions removed");
  await page.getByRole("button", { name: "More actions for Future Orbit", exact: true }).click();
  const menu = page.getByRole("menu");
  for (const label of ["View Details", "Mark Watched", "Mark Unwatched", "Remove from Continue Watching", "Add to Watchlist"]) {
    await menu.getByRole("menuitem", { name: label, exact: true }).waitFor();
  }
  if (shots) await page.screenshot({ path: resolve(shots, "home-continue-context-menu.png"), fullPage: false });
  await menu.getByRole("menuitem", { name: "Add to Watchlist", exact: true }).click();
  await page.waitForFunction(() => true);
  await page.waitForTimeout(200);
  assert.ok(syncWrites.some((write) => write.changes.some((change) => change.kind === "watchlist" && change.item === "tmdb:movie:500")), "context menu adds title to watchlist");
  await page.getByRole("button", { name: "More actions for Future Orbit", exact: true }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Mark Watched", exact: true }).click();
  await page.locator(".mv-continue-card").waitFor({ state: "detached" });
  assert.ok(syncWrites.some((write) => write.changes.some((change) => change.kind === "progress" && change.completed === true)), "context menu marks watched");
  assert.deepEqual(errors, []);
  console.log("Home hero and Continue Watching refinement checks passed");
} finally {
  await browser.close();
}
