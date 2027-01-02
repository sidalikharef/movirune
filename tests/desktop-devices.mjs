import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  let sessions = [
    { id: "s1", device: "Linux desktop", expires_at: "2027-02-01T10:00:00Z", last_active_at: "2027-01-02T09:00:00Z" },
    { id: "s2", device: "Pixel phone", expires_at: "2027-02-01T10:00:00Z", last_active_at: "2027-01-02T08:00:00Z" },
  ];
  const renames = [];
  const revokes = [];
  let remoteEnabled = false;
  const connectSettings = [];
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
    if (path === "/v1/profiles/p1/sync" && method === "GET") return route.fulfill({ json: { entries: [], cursor: 0, more: false } });
    if (path === "/v1/connect/presence" && method === "PUT") return route.fulfill({ json: { remoteEnabled, heartbeatIntervalSeconds: 5, presenceTimeoutSeconds: 20, controllers: [] } });
    if (path === "/v1/connect/settings" && method === "PUT") {
      remoteEnabled = Boolean(body?.remoteEnabled);
      connectSettings.push(remoteEnabled);
      return route.fulfill({ json: { remoteEnabled, updatedAt: new Date().toISOString() } });
    }
    if (path === "/v1/connect/poll" && method === "POST") return route.fulfill({ json: { commands: [], controllers: [] } });
    if (path === "/v1/sessions" && method === "GET") return route.fulfill({ json: sessions });
    if (path.startsWith("/v1/sessions/") && method === "PUT") {
      const id = path.split("/").pop(); renames.push({ id, device: body?.device });
      sessions = sessions.map((row) => row.id === id ? { ...row, device: body.device } : row);
      return route.fulfill({ json: { ok: true, device: body.device } });
    }
    if (path.startsWith("/v1/sessions/") && method === "DELETE") {
      const id = path.split("/").pop(); revokes.push(id);
      sessions = sessions.filter((row) => row.id !== id);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/v1/profiles/p1/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: { id: "tmdb:movie:1", Name: "Device Hero", Date: "2026-01-01", Language: "en", Overview: "Fixture", Rating: 8, Runtime: 100, Poster: "/p.jpg", Backdrop: "/b.jpg", Genres: [], Seasons: [], Episodes: [] }, featured: [], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p1/notifications") return route.fulfill({ json: { notifications: [], unread: 0, preferences: { enabled: true, newEpisodes: true, upcomingMovies: true, quietStart: null, quietEnd: null, utcOffsetMinutes: 0 }, quiet: false, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.locator(".mv-sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Devices", exact: true }).click();
  await page.getByText("Pixel phone", { exact: true }).waitFor();
  const remoteToggle = page.getByLabel("Allow remote control on this device");
  await remoteToggle.waitFor();
  assert.equal(await remoteToggle.isChecked(), false);
  await remoteToggle.click();
  await page.getByText("Remote control is enabled. No phone is currently connected.").waitFor();
  assert.equal(await remoteToggle.isChecked(), true);
  assert.deepEqual(connectSettings, [true]);
  await remoteToggle.click();
  await page.getByText("Remote control is disabled.", { exact: true }).waitFor();
  assert.equal(await remoteToggle.isChecked(), false);
  assert.deepEqual(connectSettings, [true, false]);
  assert.equal(await page.getByText(/This device/).count(), 1);
  assert.equal(await page.getByText(/capabilities not remotely verified/).count(), 2);
  assert.equal(await page.getByText(/last active/).count(), 2);
  await page.getByRole("button", { name: "Rename", exact: true }).last().click();
  await page.getByLabel("Device name").fill("Bedroom phone");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await page.getByText("Bedroom phone", { exact: true }).waitFor();
  assert.deepEqual(renames, [{ id: "s2", device: "Bedroom phone" }]);
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page.getByText("Bedroom phone", { exact: true }).waitFor({ state: "detached" });
  assert.deepEqual(revokes, ["s2"]);
  assert.deepEqual(errors, []);
  console.log("Device session listing, rename and disconnect checks passed");
} finally {
  await browser.close();
}
