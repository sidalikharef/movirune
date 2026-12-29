import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
const browser = await chromium.launch({
  executablePath: process.env.MOVIRUNE_TEST_CHROMIUM || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(7000);
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const entries = new Map();
  let revision = 0;
  const movie = {
    id: "tmdb:movie:101",
    Name: "Fixture movie",
    Date: "2026-01-01",
    Genres: ["Drama"],
    Overview: "A fixture, not a real movie.",
    Rating: 7,
    Poster: "",
    Backdrop: "",
  };
  const series = {
    id: "tmdb:tv:102",
    Name: "Fixture series",
    Date: "2026-01-01",
    Genres: [],
    Overview: "Fixture series.",
    Seasons: [{ Name: "Season 1", Season: 1 }],
    Episodes: [],
  };
  await page.route(
    "https://movirune-server.sidalikharef.cc/v1/**",
    async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        method = req.method();
      const headers = {
        "access-control-allow-origin": "http://vidaa.test",
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST",
      };
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
      const body = req.postDataJSON(),
        path = url.pathname;
      requests.push({ path, body, auth: req.headers().authorization });
      if (path === "/v1/login")
        return route.fulfill({
          headers,
          json: { access: "fixture-access", refresh: "fixture-refresh" },
        });
      assert.equal(req.headers().authorization, "Bearer fixture-access");
      if (path === "/v1/profiles")
        return route.fulfill({
          headers,
          json: [
            {
              id: "profile-one",
              name: "Fixture profile",
              locked: true,
              max_age: 18,
              avatar: "orbit",
            },
            {
              id: "kids",
              name: "Kids",
              locked: false,
              max_age: 12,
              system_kind: "kids",
              avatar: "orbit",
            },
          ],
        });
      if (path.endsWith("/unlock")) return route.fulfill({ headers, json: {} });
      if (path.endsWith("/sync")) {
        const profile = path.split("/")[3];
        if (method === "GET") {
          const own = Array.from(entries.values()).filter(
            (e) => e.profile === profile,
          );
          return route.fulfill({
            headers,
            json: { entries: own, cursor: revision, more: false },
          });
        }
        assert.equal(method, "POST");
        const change = body.changes[0];
        const key = profile + "|" + change.kind + "|" + change.item;
        assert.equal(change.base, entries.get(key)?.revision || 0);
        entries.set(key, {
          profile,
          kind: change.kind,
          item: change.item,
          value: change.delete ? null : true,
          revision: ++revision,
          updated: "2026-01-01",
        });
        return route.fulfill({ headers, json: { revisions: [revision] } });
      }
      if (path.endsWith("/discovery")) {
        const result =
          body.kind === "movie"
            ? movie
            : body.season
              ? {
                  ...series,
                  Episodes: [
                    { Name: "Fixture episode", Season: 1, Number: 1, ID: 333 },
                  ],
                }
              : series;
        return route.fulfill({
          headers,
          json: { Items: [result], More: false },
        });
      }
      if (path.endsWith("/logout")) return route.fulfill({ headers, json: {} });
      throw new Error("Unexpected API request " + path);
    },
  );
  await page.route("http://vidaa.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = "apps/vidaa/dist" + (path === "/" ? "/index.html" : path);
    return fs.existsSync(file)
      ? route.fulfill({ path: file })
      : route.fulfill({ status: 404 });
  });
  await page.goto("http://vidaa.test/");
  assert.equal(await page.locator(":focus").getAttribute("data-tv"), "email");
  await page.getByLabel("Email").fill("fixture@example.invalid");
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.locator(":focus").getAttribute("data-tv"),
    "password",
  );
  await page.getByLabel("Password").fill("fixture-password");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(":focus").getAttribute("data-tv"), "signin");
  await page.keyboard.press("Enter");
  await page.getByText("Who's watching?").waitFor();
  await page.keyboard.press("Enter");
  await page.getByText("Unlock Fixture profile").waitFor();
  await page.getByLabel("Profile PIN").fill("1234");
  await page.keyboard.press("Enter");
  await page
    .getByRole("heading", { name: "Fixture movie", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "View details" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Watch options" }).waitFor();
  await page.getByRole("button", { name: "Add favorite" }).click();
  await page.getByRole("button", { name: "Remove favorite" }).waitFor();
  await page.getByRole("button", { name: "Add to watchlist" }).click();
  await page.getByRole("button", { name: "Remove from watchlist" }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector("[data-tv=watch]")?.disabled,
  );
  await page.getByRole("button", { name: "Watch options" }).focus();
  await page.keyboard.press("Enter");
  await page
    .getByText("No authorized media origin", { exact: false })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(":focus").getAttribute("data-tv"), "hero");
  await page.getByRole("button", { name: "My library" }).click();
  await page.getByRole("button", { name: /Fixture movie/ }).waitFor();
  await page.getByRole("button", { name: "Watchlist", exact: true }).click();
  await page.getByRole("button", { name: /Fixture movie/ }).waitFor();
  await page
    .getByRole("button", { name: "Watch history", exact: true })
    .click();
  await page.getByText("No supported titles in this section.").waitFor();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: "Anime", exact: true }).click();
  await page
    .getByRole("heading", { name: "Trending anime", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Series", exact: true }).click();
  await page
    .getByRole("heading", { name: "Fixture series", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "View details" }).click();
  await page.getByRole("button", { name: "Season 1" }).click();
  await page.getByRole("button", { name: "S1 E1 · Fixture episode" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByLabel("Search titles").fill("fixture");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Fixture series/ }).waitFor();
  await page.getByRole("button", { name: "Switch profile" }).click();
  await page.getByRole("button", { name: /Kids/ }).click();
  await page.getByRole("button", { name: "View details" }).click();
  await page
    .getByText("Playback from community sources", { exact: false })
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Watch options" }).count(),
    0,
  );
  assert.equal(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
    0,
  );
  assert(
    requests.some((r) => r.path.endsWith("/unlock") && r.body.pin === "1234"),
  );
  assert(
    requests.some(
      (r) => r.body?.feed === "search" && r.body.query === "fixture",
    ),
  );
  assert(requests.some((r) => r.body?.season === 1));
  assert(
    requests.some(
      (r) =>
        r.body?.feed === "filter" &&
        r.body.genre === 16 &&
        r.body.originalLanguage === "ja",
    ),
  );
  assert.equal(
    Array.from(entries.values()).filter((e) => e.profile === "profile-one")
      .length,
    2,
  );
  assert.equal(
    Array.from(entries.values()).filter((e) => e.profile === "kids").length,
    0,
  );
  assert(!requests.some((r) => r.path.endsWith("/community")));
  assert.deepEqual(errors, []);
  console.log(
    "VIDAA authenticated fixture: login, profile/PIN, browse, remote focus, details, watch guard, search, seasons, Kids and no token persistence passed",
  );
} finally {
  await browser.close();
}
