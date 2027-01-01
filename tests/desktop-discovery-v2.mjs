import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const media = (id, name, kind = "movie", extra = {}) => ({
  id: `tmdb:${kind}:${id}`, Name: name, Date: "2025-02-01", Language: "en", Overview: "A real metadata fixture used for deterministic UI checks.",
  Rating: 8.2, Runtime: 118, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Science Fiction", "Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 200, Votes: 500, ...extra,
});
const homeMedia = media(1, "Orbit");
const homeShelf = (id, titleKey, title, type, items, itemReasons) => ({ id, titleKey, title, type, items, itemReasons, pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() });
const series = media(9, "Signal Show", "tv", {
  Genres: ["Drama"],
  NextEpisode: { Name: "Next Signal", Overview: "", Season: 2, Number: 1, ID: 901, Runtime: 45, Date: "2027-02-01", Still: "/still-901.jpg" },
  LastEpisode: { Name: "Echo", Overview: "", Season: 1, Number: 4, ID: 900, Runtime: 45, Date: "2026-12-28", Still: "/still-900.jpg" },
});
const steins = {
  movie: [media(501, "Steins;Gate: The Movie", "movie", { Anime: true, Language: "ja", Genres: ["Animation"], Rating: 8.0 })],
  tv: [
    media(502, "Steins;Gate 0", "tv", { Anime: true, Language: "ja", Genres: ["Animation"], Rating: 8.4 }),
    media(500, "Steins;Gate", "tv", { Anime: true, Language: "ja", Genres: ["Animation"], Rating: 8.8, Popularity: 700 }),
    media(503, "Steins;Gate: OVA Special", "tv", { Anime: true, Language: "ja", Genres: ["Animation"], Rating: 7.6 }),
  ],
};
const requests = { home: 0, shelves: [], discovery: [], feedback: [] };
let server = "none";
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#2d2345"/></svg>' });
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
      if (url.searchParams.get("shelf")) {
        const id = url.searchParams.get("shelf");
        requests.shelves.push(id);
        const shelves = {
          "recommended-for-you": homeShelf("recommended-for-you", "home.shelf.recommended", "Recommended for You", "recommendation", [homeMedia, media(2, "Nova"), media(3, "Drift")], { "tmdb:movie:1": { key: "genre_interest", value: "Science Fiction" } }),
          "because-you-watched": homeShelf("because-you-watched", "home.shelf.becauseWatched", "Because You Watched Orbit", "recommendation", [media(4, "Pulse"), media(2, "Nova")], { "tmdb:movie:4": { key: "because_watched", value: "Orbit" } }),
          "next-episodes": homeShelf("next-episodes", "home.shelf.nextEpisodes", "Your Next Episodes", "upcoming_episodes", [series], { "tmdb:tv:9": { key: "upcoming_episode", value: "S2 E1" } }),
          "from-watchlist": homeShelf("from-watchlist", "home.shelf.fromWatchlist", "From Your Watchlist", "list", [media(5, "Saved Light")], { "tmdb:movie:5": { key: "watchlist" } }),
        };
        return route.fulfill({ json: { shelf: shelves[id] ?? homeShelf(id, "home.shelf.recommended", id, "list", []), profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      }
      requests.home++;
      return route.fulfill({ json: {
        profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(),
        hero: homeMedia, heroReason: { key: "genre_interest", value: "Science Fiction" },
        featured: [homeMedia, media(2, "Nova")],
        shelves: [
          { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", reason: { key: "recommended" } },
          { id: "because-you-watched", titleKey: "home.shelf.becauseWatched", title: "Because You Watched Orbit", type: "recommendation", reason: { key: "because_watched", value: "Orbit" } },
          { id: "next-episodes", titleKey: "home.shelf.nextEpisodes", title: "Your Next Episodes", type: "upcoming_episodes" },
          { id: "from-watchlist", titleKey: "home.shelf.fromWatchlist", title: "From Your Watchlist", type: "list", reason: { key: "watchlist" } },
        ], coldStart: false,
      } });
    }
    if (pathname === "/v1/profiles/p1/recommendations/feedback" && method === "POST") {
      requests.feedback.push(body);
      return route.fulfill({ json: { ok: true, revision: 2 } });
    }
    if (pathname === "/v1/profiles/p1/discover/collections") {
      return route.fulfill({ json: {
        collections: [
          { id: "best-1990s", titleKey: "discover.collection.best1990s", title: "Best of the 1990s", query: { kind: "movie", feed: "filter", from: "1990-01-01", to: "1999-12-31", sort: "vote_average.desc" } },
          { id: "korean-cinema", titleKey: "discover.collection.koreanCinema", title: "Korean cinema", query: { kind: "movie", feed: "filter", originalLanguage: "ko", sort: "popularity.desc" } },
        ],
        moods: [
          { id: "feel-good", titleKey: "discover.mood.feelGood", title: "Feel Good", query: { kind: "movie", feed: "filter", genre: 35, sort: "popularity.desc" } },
          { id: "mind-bending", titleKey: "discover.mood.mindBending", title: "Mind Bending", query: { kind: "movie", feed: "filter", genres: [878, 9648], sort: "vote_average.desc" } },
        ], profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(),
      } });
    }
    if (pathname === "/v1/profiles/p1/discovery" || pathname === "/v1/public/discovery") {
      requests.discovery.push(body);
      if (body?.feed === "details") return route.fulfill({ json: { Items: [media(Number(body.id), "Orbit")], More: false } });
      if (body?.feed === "search") {
        const items = body.query.toLowerCase().includes("steins") ? (body.kind === "tv" ? steins.tv : steins.movie) : [];
        return route.fulfill({ json: { Items: items, More: false } });
      }
      if (body?.feed === "trending_day" || body?.feed === "trending" || body?.feed === "popular") return route.fulfill({ json: { Items: [media(30, "Trending One"), media(31, "Trending Two")], More: false } });
      const pageNo = body?.page ?? 1;
      return route.fulfill({ json: { Items: Array.from({ length: body?.feed === "filter" && pageNo > 1 ? 4 : 24 }, (_, index) => media(pageNo * 100 + index + 1, "Discover Film " + (pageNo * 100 + index + 1))), More: pageNo < 2 } });
    }
    if (pathname === "/v1/public/person-search") return route.fulfill({ json: [] });
    if (pathname === "/v1/profiles/p1/people") return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.getByRole("button", { name: "More Details", exact: true }).waitFor();
  await page.getByRole("button", { name: "Open Orbit", exact: true }).first().waitFor();
  assert.ok(requests.home >= 1, "home endpoint is used for signed-in profiles");
  await pause(250);
  assert.ok(requests.shelves.includes("recommended-for-you"), "first home shelf loads progressively");
  if (shots) await page.screenshot({ path: shots + "/home-v2.png", fullPage: false });

  // Details navigation and return keep Home alive.
  await page.getByRole("button", { name: "More Details", exact: true }).click();
  await page.locator(".mv-detail-hero").waitFor();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.getByRole("button", { name: "More Details", exact: true }).waitFor();

  // Recommendation feedback persists through the profile endpoint and removes the title locally.
  const feedbackTrigger = page.getByRole("button", { name: "Recommendation options for Orbit" }).first();
  await feedbackTrigger.scrollIntoViewIfNeeded();
  await feedbackTrigger.click();
  await page.getByRole("button", { name: "Not interested", exact: true }).click();
  await page.waitForFunction(() => true);
  await pause(250);
  assert.ok(requests.feedback.some((entry) => entry?.item === "tmdb:movie:1" && entry?.signal === "not_interested"), "feedback POST uses tmdb parent id");

  // Smart Discover: moods, collections, advanced filters and infinite results.
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await page.getByRole("heading", { name: "Discover", exact: true }).waitFor();
  await page.getByRole("button", { name: "Feel Good", exact: true }).waitFor();
  await page.getByRole("button", { name: "Best of the 1990s", exact: true }).waitFor();
  await page.getByRole("button", { name: "Genre", exact: true }).click();
  await page.getByRole("group", { name: "Genres" }).getByRole("button", { name: "Thriller", exact: true }).click();
  await page.getByRole("button", { name: "Language", exact: true }).click();
  await page.getByRole("group", { name: "Original language" }).getByRole("button", { name: "Korean", exact: true }).click();
  await page.getByRole("button", { name: "Year", exact: true }).click();
  await page.getByRole("group", { name: "Decade" }).getByRole("button", { name: "2020s", exact: true }).click();
  await page.getByRole("button", { name: /More filters/ }).click();
  await page.getByRole("group", { name: "Release status" }).getByRole("button", { name: "Released / ended", exact: true }).click();
  await page.getByRole("button", { name: /Fewer filters/ }).click();
  await page.locator(".mv-active-filter").first().waitFor();
  await page.waitForFunction(() => true);
  await pause(400);
  const combo = [...requests.discovery].reverse().find((body) => body?.originalLanguage === "ko");
  assert.ok(combo, "language filter request sent");
  assert.deepEqual(combo.genres, [53]);
  assert.equal(combo.from, "2020-01-01");
  assert.equal(combo.to, "2029-12-31");
  if (shots) await page.screenshot({ path: shots + "/discover-v2.png", fullPage: false });
  await page.getByRole("button", { name: "Feel Good", exact: true }).click();
  await pause(350);
  const moodRequest = [...requests.discovery].reverse().find((body) => body?.genre === 35 || body?.genres?.includes(35));
  assert.ok(moodRequest, "mood card maps to a deterministic genre filter");
  const main = page.locator("#movirune-main");
  const firstDiscoverCard = page.getByRole("button", { name: "Open Discover Film 101", exact: true }).first();
  await firstDiscoverCard.scrollIntoViewIfNeeded();
  await pause(180);
  const beforeScroll = await main.evaluate((node) => node.scrollTop);
  assert.ok(beforeScroll > 100, "Discover results are reachable by scrolling");
  await firstDiscoverCard.click();
  await page.locator(".mv-detail-hero").waitFor();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.locator(".mv-discover-page").waitFor();
  await pause(250);
  const afterScroll = await main.evaluate((node) => node.scrollTop);
  assert.ok(Math.abs(afterScroll - beforeScroll) < 30, `Discover scroll position restored after details (${afterScroll} vs ${beforeScroll})`);

  // Search grouping, relevance, empty categories, canvas background and empty state.
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const field = page.getByLabel("Search movies, series and people");
  await field.waitFor();
  const beforeBox = await field.boundingBox();
  await field.fill("Steins;Gate");
  await page.locator(".mv-search-section").first().waitFor();
  const headings = await page.locator(".mv-search-section h2").allTextContents();
  assert.equal(headings[0], "Anime Series", "exact anime series category sorted first");
  assert.ok(headings.includes("Anime Movies"));
  assert.ok(headings.includes("Anime Specials"));
  assert.equal(headings.includes("People"), false, "empty People section is hidden");
  const firstSeriesTitle = await page.locator(".mv-search-section").first().locator(".mv-poster-copy b").first().innerText();
  assert.equal(firstSeriesTitle, "Steins;Gate", "exact title before sequel");
  const afterBox = await field.boundingBox();
  assert.ok(beforeBox && afterBox && Math.abs(beforeBox.y - afterBox.y) < 2, "search field stays stable while typing");
  assert.equal(await page.locator(".mv-poster-wall").count(), 0, "decorative wall unmounts during results");
  assert.equal(await page.locator(".mv-search-backdrop").count(), 1, "cinematic blurred backdrop from strongest match");
  const panelStyle = await page.locator(".mv-results").evaluate((node) => ({ background: getComputedStyle(node).backgroundColor, border: getComputedStyle(node).borderTopWidth }));
  assert.equal(panelStyle.background, "rgba(0, 0, 0, 0)", "results have no rectangular background panel");
  assert.equal(panelStyle.border, "0px");
  if (shots) await page.screenshot({ path: shots + "/search-steins-gate.png", fullPage: false });
  await field.fill("zzzz no match");
  await page.getByText(/No results for/).waitFor();
  assert.equal(await page.locator(".mv-search-section").count(), 0, "empty sections are not rendered");

  // Shared smart filters drive Movies, Series, Anime and Search without native selects.
  const sidebar = page.locator(".mv-sidebar");
  await sidebar.getByRole("button", { name: "Movies", exact: true }).click();
  await page.getByRole("heading", { name: "Movies", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Trending Movies", exact: true }).waitFor();
  await page.getByRole("button", { name: "Genre", exact: true }).click();
  await page.getByRole("group", { name: "Genres" }).getByRole("button", { name: "Science Fiction", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.locator(".mv-active-filter").filter({ hasText: "Science Fiction" }).waitFor();
  await pause(450);
  const movieFiltered = [...requests.discovery].reverse().find((body) => body?.kind === "movie" && body?.feed === "filter" && body?.genres?.includes(878));
  assert.ok(movieFiltered, "Movies shared filter sends combined discovery query");
  assert.equal(movieFiltered.sort, "recommended");
  await page.locator(".mv-discover-grid, .mv-smart-results .mv-grid").first().waitFor();
  if (shots) await page.screenshot({ path: shots + "/catalog-movies-filtered.png", fullPage: false });
  await page.locator(".mv-smart-filter").getByRole("button", { name: "Reset filters", exact: true }).click();
  await page.getByRole("heading", { name: "Trending Movies", exact: true }).waitFor();

  await sidebar.getByRole("button", { name: "Series", exact: true }).click();
  await page.getByRole("heading", { name: "TV Series", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Trending Series", exact: true }).waitFor();
  await page.getByRole("button", { name: /More filters/ }).click();
  await page.getByRole("group", { name: "Release status" }).getByRole("button", { name: "Returning series / rumored", exact: true }).click();
  await pause(450);
  const seriesFiltered = [...requests.discovery].reverse().find((body) => body?.kind === "tv" && body?.feed === "filter" && body?.status === 0);
  assert.ok(seriesFiltered, "Series advanced status filter is sent");
  await page.locator(".mv-smart-filter").getByRole("button", { name: "Reset filters", exact: true }).click();
  await page.getByRole("heading", { name: "Trending Series", exact: true }).waitFor();

  await sidebar.getByRole("button", { name: "Anime", exact: true }).click();
  await page.getByRole("heading", { name: "Anime", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Trending Anime", exact: true }).waitFor();
  await page.getByRole("group", { name: "Format" }).getByRole("button", { name: "Anime Movies", exact: true }).click();
  await page.locator(".mv-active-filter").filter({ hasText: "Anime Movies" }).waitFor();
  await pause(450);
  const animeMovies = [...requests.discovery].reverse().find((body) => body?.kind === "movie" && body?.feed === "filter" && body?.genres?.includes(16) && body?.originalLanguage === "ja");
  assert.ok(animeMovies, "Anime movies format filters to movie anime only");
  await page.locator(".mv-smart-filter").getByRole("button", { name: "Reset filters", exact: true }).click();
  await page.getByRole("heading", { name: "Trending Anime", exact: true }).waitFor();
  assert.equal(await page.locator(".mv-catalog-page select").count(), 0, "catalog pages expose no native selects");

  await sidebar.getByRole("button", { name: "Search", exact: true }).click();
  await field.fill("Steins;Gate");
  await page.locator(".mv-search-section").first().waitFor();
  await page.getByRole("button", { name: "Language", exact: true }).click();
  await page.getByRole("group", { name: "Original language" }).getByRole("button", { name: "English", exact: true }).click();
  await page.getByText(/No results for/).waitFor();
  await page.locator(".mv-smart-filter").getByRole("button", { name: "Reset filters", exact: true }).click();
  await page.locator(".mv-search-section").first().waitFor();
  await page.locator(".mv-search-filterbar .mv-filter-menu").first().waitFor();
  assert.equal(await page.locator(".mv-search-filterbar select").count(), 0, "search filters expose no native selects");

  await sidebar.getByRole("button", { name: "My Library", exact: true }).click();
  await page.getByRole("tab", { name: /Watchlist/ }).click();
  await page.locator(".mv-watchlist-toolbar").waitFor();
  assert.equal(await page.locator(".mv-watchlist-toolbar select").count(), 0, "watchlist uses custom filter controls");
  await page.locator(".mv-watchlist-toolbar").getByRole("button", { name: "Sort", exact: true }).click();
  await page.getByRole("group", { name: "Sort" }).getByRole("button", { name: "Title", exact: true }).click();
  await page.locator(".mv-watchlist-toolbar").getByRole("button", { name: "Sort", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Desktop Home V2, Smart Discover V2 and grouped Search checks passed");
} finally {
  await browser.close();
}
