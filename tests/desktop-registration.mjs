import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const media = (id, name) => ({
  id: `tmdb:movie:${id}`, Name: name, Date: "2025-01-01", Language: "en", Overview: "A deterministic fixture for onboarding.",
  Rating: 8.1, Runtime: 112, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Science Fiction", "Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 200, Votes: 500,
});
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const registration = [];
  const profileEdits = [];
  const syncWrites = [];
  const deletions = [];
  const recoveryStarts = [];
  const recoveryCompletes = [];
  let registered = false;
  let registeredName = "";
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, headers: { "content-type": "image/svg+xml", "access-control-allow-origin": "*" }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="100%" height="100%" fill="#4e3869"/></svg>' });
    if (url.hostname !== "api.test") return route.abort();
    const path = url.pathname;
    const method = route.request().method();
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    if (path === "/v1/recovery/start" && method === "POST") { recoveryStarts.push(body); return route.fulfill({ json: { ok: true, deliveryAvailable: true } }); }
    if (path === "/v1/recovery/complete" && method === "POST") { recoveryCompletes.push(body); return route.fulfill({ json: { ok: true } }); }
    if (path === "/v1/register" && method === "POST") {
      registration.push(body);
      registered = true;
      registeredName = String(body?.name ?? "Viewer");
      return route.fulfill({ json: { access: "a", refresh: "r" } });
    }
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: false, email: "ada@example.org" } });
    if (path === "/v1/profiles" && method === "GET") return route.fulfill({ json: registered ? [
      { id: "p-main", name: registeredName, avatar: "orbit", max_age: 21, locked: false },
      { id: "p-kids", name: "Kids", avatar: "kids-owl", max_age: 7, locked: false, system_kind: "kids" },
    ] : [] });
    if (path === "/v1/profiles/p-main" && method === "PUT") { profileEdits.push(body); return route.fulfill({ json: { id: "p-main" } }); }
    if (path === "/v1/profiles/p-main/sync" && method === "GET") return route.fulfill({ json: { entries: [], cursor: 0, more: false } });
    if (path === "/v1/profiles/p-main/sync" && method === "POST") { syncWrites.push(body); return route.fulfill({ json: { revisions: [1] } }); }
    if (path === "/v1/profiles/p-main/home") {
      if (url.searchParams.get("shelf")) return route.fulfill({ json: { shelf: { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", items: [], pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() }, profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      return route.fulfill({ json: { profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Orbit"), heroReason: { key: "recommended" }, featured: [media(1, "Orbit")], shelves: [], coldStart: false } });
    }
    if (path === "/v1/profiles/p-main/community") return route.fulfill({ json: [] });
    if (path === "/v1/profiles/p-main/discovery") return route.fulfill({ json: { Items: [media(1, "Orbit")], More: false } });
    if (path === "/v1/account" && method === "DELETE") { deletions.push(body); return route.fulfill({ json: { ok: true } }); }
    if (path === "/v1/logout" && method === "POST") return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
  await page.getByRole("heading", { name: "Reset your password", exact: true }).waitFor();
  await page.getByLabel("Account email").fill("bad");
  await page.getByRole("button", { name: "Send recovery code", exact: true }).click();
  await page.getByText("Enter a valid email address.").waitFor();
  await page.getByLabel("Account email").fill("ada@example.org");
  await page.getByRole("button", { name: "Send recovery code", exact: true }).click();
  await page.getByText(/single-use recovery code was sent/).waitFor();
  assert.deepEqual(recoveryStarts, [{ email: "ada@example.org" }]);
  await page.getByLabel("Recovery code").fill("short");
  await page.getByLabel("New password").fill("new correct horse battery");
  await page.getByRole("button", { name: "Update password", exact: true }).click();
  await page.getByText(/43-character recovery code/).waitFor();
  const recoveryToken = "a".repeat(43);
  await page.getByLabel("Recovery code").fill(recoveryToken);
  await page.getByRole("button", { name: "Update password", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Password updated" }).waitFor();
  assert.deepEqual(recoveryCompletes, [{ token: recoveryToken, password: "new correct horse battery" }]);
  await page.getByRole("button", { name: "Create a free account", exact: true }).click();
  await page.getByRole("heading", { name: "Create your free account", exact: true }).waitFor();
  assert.equal(await page.getByText(/Email verification is not configured/).count(), 1);
  await page.getByLabel("Display name").fill("Ada");
  await page.getByLabel("Email").fill("ada@example.org");
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
  await page.getByLabel("Confirm password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create free account", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Accept the Terms of Service and Privacy Policy" }).waitFor();
  await page.getByLabel(/I accept the/).check();
  await page.getByLabel("Confirm password").fill("different password");
  await page.getByRole("button", { name: "Create free account", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Passwords do not match." }).waitFor();
  await page.getByLabel("Confirm password").fill("correct horse battery");
  if (shots) await page.screenshot({ path: resolve(shots, "desktop-register.png"), fullPage: false });
  await page.getByRole("button", { name: "Create free account", exact: true }).click();
  await page.getByRole("heading", { name: "Welcome, Ada", exact: true }).waitFor();
  assert.equal(registration.length, 1);
  assert.deepEqual({ ...registration[0], password: "redacted" }, { email: "ada@example.org", password: "redacted", device: "Browser", name: "Ada", acceptTerms: true });
  if (shots) await page.screenshot({ path: resolve(shots, "desktop-onboarding.png"), fullPage: false });
  await page.locator(".mv-onboarding-avatar").nth(1).click();
  await page.getByRole("group", { name: "Favorite genres (optional)" }).getByRole("button", { name: "Action", exact: true }).click();
  await page.getByRole("group", { name: "Preferred languages (optional)" }).getByRole("button", { name: "English", exact: true }).click();
  await page.getByRole("button", { name: "Open my Home", exact: true }).click();
  await page.locator(".mv-home-page").waitFor();
  assert.equal(profileEdits.length, 1, "onboarding avatar updated the initial profile");
  assert.equal(profileEdits[0].name, "Ada");
  assert.equal(profileEdits[0].avatar === "orbit", false);
  assert.equal(syncWrites.length, 1, "onboarding optional preferences synced");
  const prefs = syncWrites[0].changes[0].preferences;
  assert.deepEqual(prefs.preferredGenres, ["Action"]);
  assert.deepEqual(prefs.preferredLanguages, ["en"]);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByLabel("Confirm your password").fill("correct horse battery");
  await page.getByLabel("Type DELETE to confirm").fill("delete");
  await page.getByRole("button", { name: "Delete my account permanently", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Type DELETE exactly" }).waitFor();
  assert.equal(deletions.length, 0);
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete my account permanently", exact: true }).click();
  await page.getByRole("heading", { name: "Welcome back", exact: true }).waitFor();
  assert.equal(deletions.length, 1);
  assert.deepEqual(deletions[0], { password: "correct horse battery", confirm: "DELETE" });
  assert.deepEqual(errors, []);
  console.log("Desktop free registration, onboarding and account deletion checks passed");
} finally {
  await browser.close();
}
