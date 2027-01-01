import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (path !== "/" && !/^\/(demo|assets)\/[\w.-]+$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const file = await readFile(
      "apps/desktop/dist-fixture" + (path === "/" ? "/fixture.html" : path),
    );
    res.setHeader(
      "Content-Type",
      path.endsWith(".js")
        ? "application/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : path.endsWith(".webp")
            ? "image/webp"
            : "text/html",
    );
    res.end(file);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(15173, "127.0.0.1", resolve));
const browser = await chromium.launch();
const email = randomBytes(12).toString("hex") + "@example.org",
  password = randomBytes(16).toString("hex");
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5500);
  page.on("pageerror", (e) => console.error(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const text = (name) => page.getByText(name, { exact: true }).waitFor();
  const login = async (action) => {
    await click("Profiles");
    if (action === "Register") {
      await page.getByLabel("Display name").fill("Account Viewer");
      await page.getByLabel(/Accept the/).check();
    }
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await click(action);
    await text("Create a profile");
  };
  await page.goto("http://127.0.0.1:15173");
  await click("+ Watchlist");
  const registration = page.waitForResponse((r) =>
    r.url().endsWith("/v1/register"),
  );
  await login("Register");
  const reply = await registration;
  const tokens = await reply.json();
  const headers = { Authorization: "Bearer " + tokens.access };
  const loginURL = new URL("/v1/login", reply.url()).href;
  const other = await page.request.post(loginURL, {
    data: { email, password, device: "Second device" },
  });
  assert.ok(other.ok());
  const second = await other.json();
  await click("Show sessions");
  page.once("dialog", (d) => d.accept());
  await click("Revoke session");
  await page
    .getByRole("button", { name: "Revoke session" })
    .waitFor({ state: "detached" });
  assert.equal(
    (
      await page.request.get(new URL("/v1/me", reply.url()).href, {
        headers: { Authorization: "Bearer " + second.access },
      })
    ).status(),
    401,
  );
  for (const name of ["Nova", "Moon"]) {
    await page.getByLabel("Profile name").fill(name);
    if (name === "Moon") await page.getByLabel("Optional PIN").fill("1528");
    await click("Create profile");
    await text("Use " + name);
  }
  const firstPull = page.waitForResponse((r) => r.url().includes("/sync?"));
  await click("Use Nova");
  await text("Syncing Nova");
  if (process.env.CAPTURE)
    await page.screenshot({ path: "/tmp/movi-account.png" });
  const target = (await firstPull).url().split("?")[0];
  assert.ok(
    (
      await page.request.post(target, {
        headers,
        data: {
          changes: [
            {
              kind: "progress",
              key: "checkpoint",
              item: "example-episode",
              series: "example",
              position: 42,
              duration: 300,
              base: 0,
            },
          ],
        },
      })
    ).ok(),
  );
  await click("Discover");
  await click("Live discovery");
  await page.getByText(/TMDB is not configured/).waitFor();
  assert.equal(await page.getByText("Last Orbit", { exact: true }).count(), 0);
  await page.route("**/discovery", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const q = req.postDataJSON();
    const record = {
      id: "tmdb:tv:8",
      Name: "Fixture series",
      Date: "2020-05-03",
      Language: "en",
      Rating: 8,
      Runtime: 45,
      Overview: "Automated test only",
      Genres: ["Drama"],
      Cast: ["Fixture actor"],
      Crew: null,
      Seasons: [{ Name: "Season 1", Season: 1 }],
      Episodes:
        q.season === 1 ? [{ Name: "First episode", Number: 1, ID: 81 }] : null,
    };
    await route.fulfill({
      json: { Items: [record], More: false },
      headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:15173" },
    });
  });
  await click("Retry");
  await page
    .getByRole("heading", { name: "Fixture series", exact: true })
    .waitFor();
  await click("View details");
  await click("Season 1");
  await page.getByText("1 · First episode").click();
  await click("View sources");
  await page.getByText(/No authorized playable sources/).waitFor();
  await click("Offline demo");
  await page.unroute("**/discovery");
  await click("Add-ons");
  await page.getByLabel("Manifest URL").fill("https://localhost/manifest.json");
  await click("Review manifest");
  await text(
    "Request failed. Check server approval, profile access and manifest availability.",
  );
  await click("Install and enable TVmaze");
  const tvmaze = page.locator("section.provider > fieldset").nth(1);
  await tvmaze.getByRole("button", { name: "Disable", exact: true }).click();
  await tvmaze.getByRole("button", { name: "Enable", exact: true }).click();
  await page.getByLabel("Series title").waitFor();
  if (process.env.MOVIRUNE_LIVE_TVMAZE === "1") {
    await page.getByLabel("Series title").fill("Dark");
    await click("Search TVmaze");
    await page
      .getByRole("heading", { name: "Dark", exact: true })
      .first()
      .waitFor();
    console.log("live TVmaze passed");
  }
  await click("Continue Watching");
  await click("Sync now");
  await text("42 of 300 seconds");
  page.once("dialog", (d) => d.accept());
  const deleted = page.waitForResponse(
    (r) => r.url().includes("/sync?") && r.status() === 200,
  );
  await click("Remove from history");
  await deleted;
  await text("No progress in this profile.");
  await click("Watchlist");
  await text("Save a title from Home to see it here.");
  await click("Settings");
  page.once("dialog", (d) => d.accept());
  const sync = () =>
    page.waitForResponse(
      (r) => r.url().includes("/sync?") && r.status() === 200,
    );
  await Promise.all([sync(), click("Import guest watchlist")]);
  await click("Watchlist");
  await page.locator(".poster").waitFor();
  await click("Settings");
  await Promise.all([sync(), page.getByLabel("Popular").uncheck()]);
  await click("Profiles");
  await page.getByLabel("PIN for Moon").fill("1528");
  await click("Use Moon");
  await text("Syncing Moon");
  await click("Add-ons");
  await text("Install and enable TVmaze");
  await click("Watchlist");
  await text("Save a title from Home to see it here.");
  await click("Home");
  await text("Popular");
  await page.context().setOffline(true);
  await click("+ Watchlist");
  await page.getByText(/Sync unavailable/).waitFor();
  await Promise.all([sync(), page.context().setOffline(false)]);
  await page.getByText(/Sync unavailable/).waitFor({ state: "hidden" });
  await click("Profiles");
  const keys = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("movirune-state");
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("local", "readwrite");
            const table = tx.objectStore("local");
            const all = table.getAllKeys();
            tx.oncomplete = () => {
              db.close();
              resolve(all.result);
            };
            tx.onabort = () => reject(tx.error);
          };
        }),
    );
  const before = await keys();
  assert(before.includes("guest"));
  assert(before.filter((k) => k.startsWith("profile:")).length >= 2);
  page.once("dialog", (d) => d.dismiss());
  await click("Sign out");
  assert.deepEqual(await keys(), before);
  page.once("dialog", (d) => d.accept());
  await click("Sign out");
  await text("Signed out.");
  assert.deepEqual(await keys(), ["guest"]);
  await text("Sign in");
  await page.reload();
  await login("Sign in");
  await click("Use Nova");
  await text("Syncing Nova");
  await click("Home");
  await text("✓ Saved");
  await click("Add-ons");
  page.once("dialog", (d) => d.accept());
  await click("Uninstall");
  await text("Install and enable TVmaze");
  await click("Home");
  assert.equal(await page.getByText("Popular", { exact: true }).count(), 0);
  assert(
    !JSON.stringify(
      await page.evaluate(() => [localStorage, sessionStorage]),
    ).includes(password),
  );
  await click("Profiles");
  await page.getByText("Manage Nova", { exact: true }).click();
  await page.getByLabel("Display name").fill("Orion");
  await page.getByLabel("New profile PIN").fill("4197");
  await click("Save profile");
  await text("Profile saved. Select it again to continue.");
  await page.getByLabel("PIN for Orion").fill("4196");
  await click("Use Orion");
  await text("Check your credentials or PIN.");
  await page.getByLabel("PIN for Orion").fill("4197");
  await click("Use Orion");
  await text("Syncing Orion");
  await page.getByText("Manage Orion", { exact: true }).click();
  await page.getByLabel("Remove PIN").check();
  page.once("dialog", (d) => d.accept());
  await click("Save profile");
  await text("Profile saved. Select it again to continue.");
  assert.equal(await page.getByLabel("PIN for Orion").count(), 0);
  await click("Use Orion");
  await text("Syncing Orion");
  await page.getByText("Manage Orion", { exact: true }).click();
  page.once("dialog", (d) => d.dismiss());
  await click("Delete profile");
  await text("Syncing Orion");
  page.once("dialog", (d) => d.accept());
  await click("Delete profile");
  await text("Profile deleted.");
  await text("Use Moon");
  const id = new URL(target).pathname.split("/")[3];
  assert.equal(
    await page.evaluate(async (id) => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open("movirune-state");
        req.onsuccess = () => resolve(req.result);
      });
      return new Promise((resolve) => {
        const req = db.transaction("local").objectStore("local").getAllKeys();
        req.onsuccess = () =>
          resolve(req.result.some((k) => k.endsWith(":" + id)));
      });
    }, id),
    false,
  );
  await page.getByText("Account security", { exact: true }).click();
  const changed = randomBytes(16).toString("hex");
  await page.getByLabel("Current password", { exact: true }).fill(password);
  await page.getByLabel("New password", { exact: true }).fill(changed);
  await page.getByLabel("Confirm password", { exact: true }).fill(changed);
  page.once("dialog", (d) => d.accept());
  await click("Change password");
  await text("Password changed. Sign in again.");
  assert.deepEqual(await keys(), ["guest"]);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await text("Check your credentials or PIN.");
  assert.equal(await page.getByLabel("Email").inputValue(), email);
  assert.equal(await page.getByLabel("Password", { exact: true }).inputValue(), "");
  await page.getByLabel("Password", { exact: true }).fill(changed);
  await click("Sign in");
  await text("Use Moon");
  assert.equal(await page.getByText("Use Orion", { exact: true }).count(), 0);
  console.log(
    "rename, PIN, deletion, cache removal and password change passed",
  );
  console.log(
    "browser account creation, explicit guest import, preference sync, profile isolation, PIN unlock, offline retry and re-login passed",
  );
} finally {
  await browser.close();
  server.close();
}
