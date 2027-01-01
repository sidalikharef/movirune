import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const label = process.env.MOVIRUNE_LABEL || "after";
const outDir = resolve(process.env.CAPTURE_DIR || "docs/screenshots/intelligent-v2");
mkdirSync(outDir, { recursive: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const media = (id, name, kind = "movie", extra = {}) => ({
  id: `tmdb:${kind}:${id}`, Name: name, Date: "2025-02-01", Language: "en", Overview: "A metadata fixture used to exercise layout and grouping.",
  Rating: 8.1, Runtime: 112, Poster: `/poster-${id}.jpg`, Backdrop: `/backdrop-${id}.jpg`, Logo: "",
  Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [], Popularity: 180, Votes: 400, ...extra,
});
const anime = (id, name, kind, extra = {}) => media(id, name, kind, { Anime: true, Language: "ja", Genres: ["Animation", "Drama"], ...extra });
const searches = {
  "Steins;Gate": {
    tv: [anime(7102, "Steins;Gate 0", "tv", { Rating: 8.4 }), anime(7101, "Steins;Gate", "tv", { Rating: 8.8, Popularity: 900 }), anime(7104, "Steins;Gate: OVA Special", "tv", { Rating: 7.6 })],
    movie: [anime(7103, "Steins;Gate: The Movie", "movie", { Rating: 8.0 }), media(7105, "Steins;Gate Live Action", "movie", { Language: "en", Rating: 5.5, Genres: ["Drama"] })],
  },
  "One Piece": {
    tv: [anime(7202, "One Piece Film Special", "tv", { Rating: 7.7 }), anime(7201, "One Piece", "tv", { Rating: 8.7, Popularity: 1200 })],
    movie: [anime(7203, "One Piece Film: Red", "movie", { Rating: 7.6 }), anime(7204, "One Piece Film: Gold", "movie", { Rating: 7.3 })],
  },
  Naruto: {
    tv: [anime(7302, "Naruto Shippuden", "tv", { Rating: 8.6 }), anime(7301, "Naruto", "tv", { Rating: 8.4, Popularity: 1000 }), anime(7305, "Naruto OVA Special", "tv", { Rating: 7.2 })],
    movie: [anime(7303, "Naruto the Movie", "movie", { Rating: 7.5 })],
  },
  Batman: {
    tv: [media(7402, "Batman: The Animated Series", "tv", { Genres: ["Animation", "Action"], Rating: 9.0, Language: "en" })],
    movie: [media(7401, "Batman", "movie", { Rating: 7.5, Popularity: 800 }), media(7403, "Batman Returns", "movie", { Rating: 7.0 }), media(7404, "Batman Begins", "movie", { Rating: 8.2 })],
  },
  "The Office": {
    tv: [media(7502, "The Office US", "tv", { Genres: ["Comedy"], Rating: 8.9 }), media(7501, "The Office", "tv", { Genres: ["Comedy"], Rating: 8.5, Popularity: 900 })],
    movie: [media(7503, "The Office Movie", "movie", { Genres: ["Comedy"], Rating: 6.2 })],
  },
};
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.test") {
      const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
      return path.startsWith(dist + "/") && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname === "image.tmdb.org") {
      const seed = [...url.pathname].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7) % 360;
      return route.fulfill({ status: 200, contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="960"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${seed} 48% 29%)"/><stop offset="1" stop-color="hsl(${(seed + 55) % 360} 42% 12%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>` });
    }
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
      const id = url.searchParams.get("shelf");
      const shelf = (shelfId, titleKey, title, type, items) => ({ id: shelfId, titleKey, title, type, items, pagination: { page: 1, more: false }, refreshedAt: new Date().toISOString() });
      if (id) {
        const shelves = {
          "recommended-for-you": shelf(id, "home.shelf.recommended", "Recommended for You", "recommendation", [media(1, "Orbit"), media(2, "Nova"), media(3, "Drift"), media(4, "Pulse"), media(5, "Aurora"), media(6, "Echo")]),
          "trending-today": shelf(id, "home.shelf.trendingToday", "Trending Today", "list", [media(11, "Solaris"), media(12, "Horizon"), media(13, "Nightfall")]),
        };
        return route.fulfill({ json: { shelf: shelves[id] ?? shelf(id, "home.shelf.recommended", "Recommended for You", "list", []), profileRevision: 1, locale: "en", generatedAt: new Date().toISOString() } });
      }
      return route.fulfill({ json: {
        profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(), hero: media(1, "Orbit"), heroReason: { key: "genre_interest", value: "Science Fiction" },
        featured: [media(1, "Orbit"), media(2, "Nova")],
        shelves: [
          { id: "recommended-for-you", titleKey: "home.shelf.recommended", title: "Recommended for You", type: "recommendation", reason: { key: "recommended" } },
          { id: "trending-today", titleKey: "home.shelf.trendingToday", title: "Trending Today", type: "list", reason: { key: "trending" } },
          { id: "coming-soon", titleKey: "home.shelf.comingSoon", title: "Coming Soon", type: "list", reason: { key: "upcoming" } },
        ], coldStart: false,
      } });
    }
    if (pathname === "/v1/profiles/p1/discover/collections") {
      const definitions = (prefix, items) => items.map(([id, titleKey, title], index) => ({ id, titleKey, title, query: { kind: "movie", feed: "filter", genre: 18 + index, sort: "popularity.desc" } }));
      return route.fulfill({ json: {
        collections: definitions("collection", [["best-1990s", "discover.collection.best1990s", "Best of the 1990s"], ["best-2000s", "discover.collection.best2000s", "Best of the 2000s"], ["modern-scifi", "discover.collection.modernScifi", "Modern science fiction"], ["psychological-thrillers", "discover.collection.psychologicalThrillers", "Psychological thrillers"], ["anime-essentials", "discover.collection.animeEssentials", "Anime essentials"], ["world-cinema", "discover.collection.worldCinema", "World cinema"], ["korean-cinema", "discover.collection.koreanCinema", "Korean cinema"], ["arabic-cinema", "discover.collection.arabicCinema", "Arabic cinema"], ["french-language-films", "discover.collection.frenchFilms", "French-language films"], ["underrated-scifi", "discover.collection.underratedScifi", "Underrated science fiction"]]),
        moods: definitions("mood", [["feel-good", "discover.mood.feelGood", "Feel Good"], ["mind-bending", "discover.mood.mindBending", "Mind Bending"], ["dark-mysterious", "discover.mood.darkMysterious", "Dark & Mysterious"], ["adrenaline-rush", "discover.mood.adrenalineRush", "Adrenaline Rush"], ["emotional-stories", "discover.mood.emotionalStories", "Emotional Stories"], ["romantic-night", "discover.mood.romanticNight", "Romantic Night"], ["family-night", "discover.mood.familyNight", "Family Night"], ["laugh-out-loud", "discover.mood.laughOutLoud", "Laugh Out Loud"], ["late-night-horror", "discover.mood.lateNightHorror", "Late Night Horror"], ["epic-adventures", "discover.mood.epicAdventures", "Epic Adventures"], ["sci-fi-worlds", "discover.mood.sciFiWorlds", "Sci-Fi Worlds"], ["relaxing-evening", "discover.mood.relaxingEvening", "Relaxing Evening"], ["crime-investigation", "discover.mood.crimeInvestigation", "Crime & Investigation"], ["short-and-sweet", "discover.mood.shortAndSweet", "Short and Sweet"]]),
        profileRevision: 1, locale: "en", generatedAt: new Date().toISOString(),
      } });
    }
    if (pathname === "/v1/profiles/p1/discovery" || pathname === "/v1/public/discovery") {
      if (body?.feed === "details") return route.fulfill({ json: { Items: [media(Number(body.id), "Orbit")], More: false } });
      if (body?.feed === "search") {
        const query = String(body.query ?? "");
        const match = Object.keys(searches).find((key) => key.toLowerCase() === query.toLowerCase());
        const data = match ? searches[match] : null;
        return route.fulfill({ json: { Items: data ? (body.kind === "tv" ? data.tv : data.movie) : [], More: false } });
      }
      return route.fulfill({ json: { Items: Array.from({ length: 18 }, (_, index) => media(index + 100, "Cinema Title " + (index + 1), index % 4 === 0 ? "tv" : "movie", { Rating: 6.6 + (index % 5) * 0.4 })), More: false } });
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
  await page.locator(".mv-app").waitFor();
  if (label === "after") {
    await page.locator(".mv-hero .mv-btn").first().waitFor();
    await page.locator(".mv-poster-open").first().waitFor({ timeout: 8000 }).catch(() => undefined);
    await pause(300);
    await page.screenshot({ path: resolve(outDir, "after-home.png") });
    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await page.getByRole("heading", { name: "Discover", exact: true }).waitFor();
    await page.locator(".mv-discover-grid .mv-poster-open").first().waitFor({ timeout: 8000 }).catch(() => undefined);
    await pause(350);
    await page.screenshot({ path: resolve(outDir, "after-discover.png") });
  }
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const field = page.getByLabel("Search movies, series and people");
  await field.waitFor();
  for (const query of ["Steins;Gate", "One Piece", "Naruto", "Batman", "The Office"]) {
    await field.fill(query);
    await pause(420);
    if (label === "after") await page.locator(".mv-search-section").first().waitFor();
    else await page.locator(".mv-results .mv-poster-open").first().waitFor();
    await pause(250);
    const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    await page.screenshot({ path: resolve(outDir, `${label}-search-${slug}.png`), fullPage: false });
  }
  console.log("Captured", label, "screenshots to", outDir);
} finally {
  await browser.close();
}
