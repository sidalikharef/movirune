import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

const imageSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#221a3a"/></svg>';
const seasonList = Array.from({ length: 14 }, (_, index) => ({
  Name: index === 0 ? "Specials" : "Season " + index,
  Season: index,
  EpisodeCount: index === 0 ? 1 : index === 13 ? 0 : index === 2 ? 2 : 8,
  Date: index === 13 ? "2027-01-01" : index === 0 ? "2021-06-01" : String(2020 + Math.min(index, 5)) + "-01-01",
  Poster: index === 2 || index === 13 || index === 0 ? "" : "/season-" + index + ".jpg",
}));
const episodesBySeason = {
  0: [{ ID: 1, Season: 0, Number: 1, Name: "Festival Short", Overview: "A special prologue episode with a deliberately long synopsis that should clamp cleanly to two lines without distorting the episode card height or breaking the shelf layout across different viewport sizes.", Still: "/special.jpg", Date: "2021-06-01", Runtime: 24, Rating: 8.4 }],
  1: [{ ID: 11, Season: 1, Number: 1, Name: "First Light", Overview: "The crew finds a signal in the dark.", Still: "/s1e1.jpg", Date: "2020-01-01", Runtime: 45, Rating: 8.2 }, { ID: 12, Season: 1, Number: 2, Name: "Second Light", Overview: "A second episode.", Still: "", Date: "2020-01-08", Runtime: 44, Rating: 7.9 }],
  2: [
    { ID: 21, Season: 2, Number: 1, Name: "A Very Long Episode Title That Should Clamp Across Two Lines Without Shifting The Card", Overview: "A concise but meaningful episode synopsis about returning to the observatory and discovering a hidden archive beneath the old radio tower while the city sleeps.", Still: "/s2e1.jpg", Date: "2021-02-01", Runtime: 48, Rating: 8.7 },
    { ID: 22, Season: 2, Number: 2, Name: "Short", Overview: "Short synopsis.", Still: "", Date: "2021-02-08", Runtime: 47, Rating: 8.0 },
  ],
};
const series = {
  id: "tmdb:tv:100", Name: "Starlight Saga", Date: "2020-01-01", Language: "ja", Anime: true, Overview: "A cinematic series following astronomers who chart an impossible signal above the city.", Rating: 8.6, Runtime: 48,
  Poster: "/poster.jpg", Backdrop: "/backdrop.jpg", Logo: "/logo.png", IMDB: "tt0000100", Genres: ["Animation", "Science Fiction"],
  Cast: [], Crew: null, CrewCredits: [], Trailers: [], Related: [], Seasons: seasonList, Episodes: null,
};
const sources = [
  { provider: "Provider Alpha", name: "1080p HEVC · Dual Audio", url: "https://media.example/alpha-1080.mp4", kind: "https", detail: "JP+EN audio · English subtitles · 5.1 surround", resolution: "1080p", videoCodec: "HEVC", audioCodec: "AAC", audioChannels: "5.1", size: "1.2 GB", sizeBytes: 1288490188, audioLanguages: ["ja", "en"], subtitleLanguages: ["en"], flags: ["dual", "subtitles"], metadataSource: "provider" },
  { provider: "Provider Alpha", name: "720p H.264", url: "https://media.example/alpha-720.mp4", kind: "https", detail: "Japanese original audio", resolution: "720p", videoCodec: "H.264", audioCodec: "AAC", audioChannels: "2.0", size: "450 MB", sizeBytes: 471859200, audioLanguages: ["ja-JP"], subtitleLanguages: ["ar", "fr"], flags: ["original", "sub"], metadataSource: "provider" },
  { provider: "Provider Beta", name: "4K AV1 HDR", url: "https://media.example/beta-4k.mp4", kind: "https", detail: "English dub · HDR10+ transfer", resolution: "4K", hdr: ["HDR10+"], videoCodec: "AV1", audioCodec: "Opus", audioChannels: "7.1", size: "8.5 GB", sizeBytes: 9126805504, audioLanguages: ["en"], subtitleLanguages: [], flags: ["dub"], metadataSource: "provider" },
  { provider: "Provider Beta", name: "Adaptive HLS", kind: "unsupported", detail: "HLS/DASH transport is not supported in this alpha.", audioLanguages: ["ja"], subtitleLanguages: ["en"], flags: ["original", "sub"], metadataSource: "provider" },
];
const profile = { id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false, system_kind: "" };

async function mockApi(page) {
  let entries = [{ kind: "progress", item: "tmdb:tv:100:s2:e1", value: { name: "Starlight Saga S2E1", position: 42, duration: 2880, completed: false }, revision: 1, updated: "2026-12-19T10:00:00Z" }];
  const communityBodies = [];
  await page.route("https://api.test/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE" } });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === "/v1/login" && method === "POST") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (path === "/v1/profiles" && method === "GET") return route.fulfill({ json: [profile] });
    if (path.endsWith("/sync") && method === "GET") return route.fulfill({ json: { entries, more: false, cursor: 1 } });
    if (path.endsWith("/sync") && method === "POST") {
      const body = request.postDataJSON();
      for (const change of body.changes || []) {
        const existing = entries.find((entry) => entry.kind === change.kind && entry.item === change.item);
        if (existing) entries = entries.filter((entry) => entry !== existing);
        entries.push({ kind: change.kind, item: change.item, value: change.delete ? null : (change.preference ?? change.value ?? { name: change.item, position: change.position ?? 0, duration: change.duration ?? 1, completed: change.completed ?? false }), revision: (existing?.revision || 0) + 1, updated: "2026-12-19T10:01:00Z" });
      }
      return route.fulfill({ json: { revisions: (body.changes || []).map((_, index) => index + 1) } });
    }
    if (path.endsWith("/community") && method === "POST") {
      const body = request.postDataJSON(); communityBodies.push(body);
      if (body.action === "streams") return route.fulfill({ json: sources });
      if (body.action === "list") return route.fulfill({ json: [] });
      return route.fulfill({ json: { ok: true } });
    }
    if ((path === "/v1/public/discovery" || path.endsWith("/discovery")) && method === "POST") {
      const body = request.postDataJSON();
      if (body.feed === "details") {
        if (body.season !== undefined) return route.fulfill({ json: { Items: [{ ...series, Episodes: episodesBySeason[body.season] || [] }], More: false } });
        return route.fulfill({ json: { Items: [series], More: false } });
      }
      return route.fulfill({ json: { Items: [series], More: false } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  return { communityBodies, initialEntries: () => entries };
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let navigations = 0;
  page.on("framenavigated", () => { navigations += 1; });
  await page.route("https://app.test/**", (route) => {
    const url = new URL(route.request().url());
    const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
  });
  await page.route("https://image.tmdb.org/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: imageSvg }));
  const api = await mockApi(page);
  await page.goto("https://app.test/");
  await page.locator('input[autocomplete="username"]').fill("owner@example.org");
  await page.locator('input[autocomplete="current-password"]').fill("fixture-login-value");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Who's watching?" }).waitFor();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.getByRole("button", { name: "View details", exact: true }).first().click();
  await page.getByRole("heading", { name: "Starlight Saga", exact: true }).waitFor();
  const initialNavigations = navigations;

  // Visual season selector.
  const shelf = page.locator(".mv-season-shelf");
  await shelf.waitFor();
  assert.equal(await shelf.locator(".mv-season-card").count(), 14, "all real seasons render in the shelf");
  const selectedSeason = shelf.locator(".mv-season-card.selected");
  assert.equal(await selectedSeason.getAttribute("aria-selected"), "true");
  // In-progress history (S2E1) should auto-select Season 2.
  assert.match(await selectedSeason.innerText(), /Season 2/);
  const seasonOne = shelf.locator('.mv-season-card').nth(1);
  await seasonOne.waitFor();
  assert.match(await seasonOne.innerText(), /Season 1/);
  assert.match(await seasonOne.innerText(), /8 episodes/i);
  assert.match(await seasonOne.innerText(), /2021/);
  assert.match(await seasonOne.locator("img").getAttribute("src"), /image\.tmdb\.org\/t\/p\/w342\/season-1\.jpg/);
  const seasonTwo = shelf.locator('.mv-season-card').nth(2);
  assert.equal(await seasonTwo.locator(".mv-season-poster-fallback").count(), 1, "missing season artwork uses an honest fallback");
  assert.match(await shelf.locator(".mv-season-card").filter({ hasText: "Specials" }).innerText(), /Specials/);
  assert.ok(await page.locator('select[aria-label="Season selector"]').count() === 1, "dozens of seasons expose compact dropdown alternative");
  assert.equal(await page.locator('select[aria-label="Season selector"] option').count(), 14);
  assert.match(await shelf.locator(".mv-season-card").filter({ hasText: "Season 13" }).innerText(), /Episode count unavailable/i);

  // Keyboard season navigation immediately loads another season without reloading the page.
  await selectedSeason.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => document.querySelector(".mv-season-card.selected")?.textContent?.includes("Season 1"));
  await page.getByText("First Light", { exact: true }).waitFor();
  assert.equal(navigations, initialNavigations, "changing seasons does not reload the details page");
  assert.equal(await page.locator('.mv-season-card[aria-selected="true"]').innerText().then((text) => text.includes("Season 1")), true);
  await page.locator('.mv-season-card').filter({ hasText: "Specials" }).click();
  await page.getByText("Festival Short", { exact: true }).waitFor();
  assert.match(await page.locator(".mv-season-card.selected").innerText(), /Specials/);
  await shelf.locator('.mv-season-card').nth(2).click();
  await page.getByText("A Very Long Episode Title That Should Clamp Across Two Lines Without Shifting The Card").first().waitFor();

  // Cinematic episode cards.
  const cards = page.locator(".mv-episode-card");
  assert.equal(await cards.count(), 2);
  const firstCard = cards.first();
  const geometry = await firstCard.evaluate((node) => {
    const card = node.getBoundingClientRect(); const media = node.querySelector(".mv-episode-media").getBoundingClientRect(); const image = node.querySelector(".mv-episode-media img")?.getBoundingClientRect();
    const story = node.querySelector(".mv-episode-info b"); const overview = node.querySelector(".mv-episode-overview");
    return { width: card.width, mediaRatio: media.width / media.height, imageRatio: image ? image.width / image.height : 0, nestedButtons: node.querySelectorAll("button button").length, storyHeight: story.getBoundingClientRect().height, overviewHeight: overview.getBoundingClientRect().height, overviewClamp: getComputedStyle(overview).webkitLineClamp };
  });
  assert.ok(geometry.width >= 300 && geometry.width <= 404, "episode card desktop width matches 320-420 target: " + geometry.width);
  assert.ok(Math.abs(geometry.mediaRatio - 16 / 9) < 0.03, "episode artwork maintains 16:9");
  assert.equal(geometry.nestedButtons, 0, "watched action is not nested inside the card button");
  assert.ok(geometry.overviewClamp === "2" && geometry.overviewHeight <= 52, "episode synopsis is clamped to two lines");
  assert.match(await firstCard.innerText(), /S2 E1/);
  assert.match(await firstCard.innerText(), /★ 8\.7 TMDB/);
  assert.match(await firstCard.innerText(), /2021-02-01/);
  assert.match(await firstCard.innerText(), /48 min/);
  assert.match(await firstCard.innerText(), /Resume at 0:42/);
  assert.ok(await firstCard.locator(".mv-episode-media img").count() === 1);
  assert.ok(await cards.nth(1).locator(".mv-art-fallback").count() === 1, "missing still uses fallback without invented artwork");
  assert.equal(await firstCard.locator("button.mv-episode-watched-toggle").count(), 1);
  assert.equal(await page.locator(".mv-episode-watched-toggle").first().getAttribute("aria-label").then((label) => label.startsWith("Mark watched:") || label.startsWith("Mark unwatched:")), true);
  const styles = await cards.first().evaluate((node) => ({ shellBg: getComputedStyle(node).backgroundColor, gradient: getComputedStyle(node.querySelector(".mv-episode-fade")).backgroundImage }));
  assert.match(styles.gradient, /linear-gradient/);
  assert.ok(styles.shellBg !== "rgba(0, 0, 0, 0)");
  // Mark watched/unwatched action updates state and remains a sibling control.
  const secondCard = cards.nth(1);
  await secondCard.locator(".mv-episode-watched-toggle").click();
  await secondCard.locator(".mv-episode-watched-badge").waitFor();
  assert.match(await secondCard.innerText(), /Watched/);
  assert.equal(await secondCard.locator(".mv-episode-watched-toggle").getAttribute("aria-label").then((label) => label.startsWith("Mark unwatched:")), true);
  await page.waitForTimeout(350);
  await secondCard.locator(".mv-episode-watched-toggle").click();
  await secondCard.locator(".mv-episode-watched-badge").waitFor({ state: "detached" });
  assert.equal(await firstCard.locator(".mv-episode-resume").count(), 1, "saved progress on another episode is preserved");
  // Long season toggle compacts into a list view.
  await page.getByRole("button", { name: "List view", exact: true }).click();
  await page.locator(".mv-episode-list-compact").waitFor();
  assert.equal(await page.locator(".mv-episode-list-compact .mv-episode-resume-row").count(), 2);
  await page.getByRole("button", { name: "Shelf view", exact: true }).click();
  await page.locator(".mv-episode-shelf").waitFor();

  // Open dedicated Watch Now page from the exact episode card.
  await page.locator(".mv-episode-shelf").evaluate((node) => { node.scrollLeft = 90; });
  const beforeOpen = await page.locator(".mv-episode-shelf").evaluate((node) => node.scrollLeft);
  await page.getByRole("button", { name: /Resume watching: Starlight Saga S2 E1/ }).click();
  const watch = page.locator(".mv-watch-page");
  await watch.waitFor();
  assert.equal(await watch.locator(".mv-watch-art").count(), 1, "Watch now has one full-window artwork layer");
  assert.match(await watch.locator(".mv-watch-art-image").getAttribute("src"), /s2e1\.jpg/, "selected episode still is the full-window artwork");
  assert.equal(await page.locator(".mv-detail-page").count(), 1, "details page remains mounted behind Watch now for restoration");
  assert.equal(await page.locator(".mv-watch-page .mv-source-group").count(), 0, "legacy inline source groups are gone");
  await watch.locator(".mv-watch-source").first().waitFor();
  const watchGeometry = await page.evaluate(() => {
    const pageNode = document.querySelector(".mv-watch-page"); const copy = document.querySelector(".mv-watch-copy"); const panel = document.querySelector(".mv-watch-panel"); const results = document.querySelector(".mv-watch-results");
    const c = copy.getBoundingClientRect(), p = panel.getBoundingClientRect(), w = pageNode.getBoundingClientRect();
    return { page: { x: w.x, y: w.y, width: w.width, height: w.height }, panel: { left: p.left, top: p.top, right: p.right, bottom: p.bottom, width: p.width, height: p.height }, copyCenterX: c.left + c.width / 2, copyCenterY: c.top + c.height / 2, leftAreaCenterX: p.left / 2, leftAreaCenterY: innerHeight / 2, artworkCount: pageNode.querySelectorAll(".mv-watch-art-image").length, resultsOverflow: getComputedStyle(results).overflowY, horizontalOverflow: pageNode.scrollWidth > pageNode.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, sidebarVisibility: getComputedStyle(document.querySelector(".mv-sidebar")).visibility, accent: getComputedStyle(document.querySelector(".mv-watch-source")).backgroundColor };
  });
  assert.deepEqual(watchGeometry.page, { x: 0, y: 0, width: 1280, height: 800 });
  assert.equal(watchGeometry.artworkCount, 1);
  assert.ok(Math.abs(watchGeometry.panel.width / 1280 - 0.42) < 0.03, "right source panel is approximately 40-45%");
  assert.equal(watchGeometry.panel.right, 1280);
  assert.ok(Math.abs(watchGeometry.copyCenterX - watchGeometry.leftAreaCenterX) <= 2, "title copy is horizontally centered in left artwork area");
  assert.ok(Math.abs(watchGeometry.copyCenterY - watchGeometry.leftAreaCenterY) <= 2, "title copy is vertically centered in unobstructed area");
  assert.equal(watchGeometry.resultsOverflow, "auto");
  assert.ok(!watchGeometry.horizontalOverflow, "Watch now has no horizontal overflow");
  assert.equal(watchGeometry.sidebarVisibility, "hidden", "sidebar is hidden while Watch now is open");
  assert.match(await watch.locator(".mv-watch-logo").getAttribute("src"), /logo\.png/);
  assert.match(await watch.innerText(), /S2 E1/);
  assert.match(await watch.innerText(), /A Very Long Episode Title/);

  // Progressive source panel loading, filters, language and transport labeling.
  await watch.locator(".mv-watch-source").first().waitFor();
  await watch.getByText("4 sources").waitFor();
  assert.equal(api.communityBodies.filter((body) => body.action === "streams").length, 1, "provider queried once");
  const supported = watch.locator("button.mv-watch-source");
  assert.equal(await supported.count(), 3, "unsupported source is not rendered as a playable button");
  assert.equal(await watch.locator(".mv-watch-source.is-unsupported").count(), 1);
  assert.match(await watch.locator(".mv-watch-source.is-unsupported").innerText(), /Unsupported transport/i);
  const dualCard = watch.locator("button.mv-watch-source").filter({ hasText: "1080p HEVC" });
  assert.match(await dualCard.innerText(), /1080p/);
  assert.match(await dualCard.innerText(), /HEVC/);
  assert.match(await dualCard.innerText(), /AAC 5\.1/);
  assert.match(await dualCard.innerText(), /1\.2 GB/);
  assert.match(await dualCard.innerText(), /Dual Audio/);
  assert.match(await dualCard.innerText(), /Original Audio/);
  assert.match(await dualCard.innerText(), /Audio: Japanese, English/);
  assert.match(await dualCard.innerText(), /Subtitles: English/);
  assert.match(await watch.locator("button.mv-watch-source").filter({ hasText: "4K AV1 HDR" }).innerText(), /HDR10\+/);
  assert.match(await watch.innerText(), /Resume from\s+0:42/i);
  assert.match(await watch.innerText(), /Provider-reported/);
  assert.ok(await watch.getByLabel("Provider filter").locator("option").count() >= 2);
  assert.ok(await watch.getByLabel("Provider filter").locator('option[value="movirune-service"]').count() === 1);
  assert.ok(await watch.getByLabel("Source sort").locator("option").count() === 7);
  assert.match(await watch.getByLabel("Subtitle language filter").innerText(), /Arabic/);
  assert.match(await watch.locator(".mv-watch-source").filter({ hasText: "720p H.264" }).innerText(), /🇯🇵/);
  assert.ok(!/🇺🇸/.test(await watch.locator(".mv-watch-source").filter({ hasText: "1080p HEVC" }).innerText()), "unregionalized languages do not invent a country flag");

  // Quality, language, subtitle, audio-type, sort and clear filters combine correctly.
  await watch.getByLabel("Quality filter").selectOption("720p");
  await watch.getByText("1 of 4 sources").waitFor();
  assert.equal(await watch.locator(".mv-watch-source").count(), 1);
  await watch.getByRole("button", { name: "Clear filters", exact: true }).count();
  await watch.getByLabel("Quality filter").selectOption("all");
  await watch.getByLabel("Subtitle language filter").selectOption("ar");
  await watch.getByText("1 of 4 sources").waitFor();
  await watch.getByLabel("Subtitle language filter").selectOption("all");
  await watch.getByLabel("Audio type filter").selectOption("dubbed");
  await watch.getByText("2 of 4 sources").waitFor();
  await watch.getByLabel("Audio type filter").selectOption("any");
  await watch.getByLabel("Audio language filter").selectOption("en");
  await watch.getByText("2 of 4 sources").waitFor();
  await watch.getByLabel("Audio language filter").selectOption("all");
  await watch.getByText("4 sources").waitFor();
  await watch.getByLabel("Source sort").selectOption("quality");
  assert.match(await watch.locator("button.mv-watch-source").first().innerText(), /4K AV1 HDR/);
  await watch.getByLabel("Source sort").selectOption("smallest");
  assert.match(await watch.locator("button.mv-watch-source").first().innerText(), /720p H\.264/i);
  await watch.getByLabel("Source sort").selectOption("largest");
  assert.match(await watch.locator("button.mv-watch-source").first().innerText(), /4K AV1 HDR/);
  await watch.getByLabel("Source sort").selectOption("provider");
  await watch.getByLabel("Source sort").selectOption("recommended");
  await watch.getByLabel("Anime preference").selectOption("dub");
  assert.equal(await page.evaluate(() => localStorage.getItem("movirune:anime-mode")), "dub");
  await watch.getByLabel("Audio type filter").selectOption("any");
  await watch.getByLabel("Anime preference").selectOption("any");
  assert.match(await watch.getByText(/Resume from\s+0:42/i).innerText(), /0:42/);

  // BitTorrent sources require explicit opt-in before becoming actionable.
  sources.push({ provider: "Provider Beta", name: "P2P 1080p MKV", kind: "p2p", transport: "p2p", infoHash: "0123456789abcdef0123456789abcdef01234567", trackers: ["https://tracker.example/announce"], fileHint: "Starlight.S02E01.mkv", detail: "BitTorrent fixture · 1080p", resolution: "1080p", metadataSource: "provider" });
  await watch.locator(".mv-watch-refresh").click();
  await watch.getByText("5 sources").waitFor();
  assert.equal(await watch.locator(".mv-watch-p2p input[type=checkbox]").count(), 0, "no repetitive per-session P2P checkbox");
  const gatedP2p = watch.locator(".mv-watch-source.is-unsupported").filter({ hasText: "P2P 1080p MKV" });
  assert.match(await gatedP2p.innerText(), /Enable P2P/);
  assert.match(await gatedP2p.innerText(), /BitTorrent P2P · opt-in/);
  assert.equal(await watch.getByRole("dialog").count(), 0, "P2P preference is not a modal");
  await watch.getByRole("button", { name: "Enable P2P playback", exact: true }).waitFor();
  await gatedP2p.click();
  const enabledP2p = watch.locator("button.mv-watch-source").filter({ hasText: "P2P 1080p MKV" });
  await enabledP2p.waitFor();
  assert.equal(await enabledP2p.count(), 1, "P2P source becomes playable after persistent consent");

  // Playable source selection opens the browser fallback target; native path is covered by packaged tests.
  await page.evaluate(() => { window.__openedMedia = null; window.open = (url) => { window.__openedMedia = String(url); return null; }; });
  await watch.locator("button.mv-watch-source").first().click();
  assert.match(await page.evaluate(() => window.__openedMedia), /^https:\/\/media\.example\//);
  assert.ok(await watch.locator("button.mv-watch-source.selected").count() === 1, "selected source keeps purple selected state");

  // Back restores the details page, selected season and episode shelf scroll position.
  await watch.locator(".mv-watch-back").click();
  await watch.waitFor({ state: "detached" });
  assert.match(await page.locator(".mv-season-card.selected").innerText(), /Season 2/);
  const afterReturn = await page.locator(".mv-episode-shelf").evaluate((node) => node.scrollLeft);
  assert.ok(Math.abs(afterReturn - beforeOpen) <= 2, "episode shelf scroll position is preserved after Watch now closes");

  // Responsive Watch Now geometry at compact and large windows.
  for (const [width, height] of [[800, 600], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160]]) {
    await page.setViewportSize({ width, height });
    await page.locator(".mv-episode-shelf").evaluate((node) => { node.scrollLeft = 0; });
    await page.locator(".mv-episode-card .mv-episode-open").first().click();
    const layer = page.locator(".mv-watch-page");
    await layer.waitFor();
    await layer.locator(".mv-watch-source").first().waitFor();
    const g = await layer.evaluate((node) => {
      const panel = node.querySelector(".mv-watch-panel").getBoundingClientRect(); const copy = node.querySelector(".mv-watch-copy").getBoundingClientRect(); const art = node.querySelector(".mv-watch-art").getBoundingClientRect(); const results = node.querySelector(".mv-watch-results");
      const r = node.getBoundingClientRect();
      return { page: { x: r.x, y: r.y, width: r.width, height: r.height }, panelWidth: panel.width, panelInside: panel.left >= -1 && panel.right <= innerWidth + 1 && panel.top >= -1 && panel.bottom <= innerHeight + 1, copyInside: copy.left >= -1 && copy.right <= innerWidth + 1 && copy.top >= -1 && copy.bottom <= innerHeight + 1, artCover: art.width === innerWidth && art.height === innerHeight, noHorizontal: node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, resultsScrollable: results.scrollHeight >= results.clientHeight };
    });
    assert.deepEqual(g.page, { x: 0, y: 0, width, height }, "Watch now fills viewport at " + width);
    assert.ok(g.artCover && g.panelInside && g.copyInside && g.noHorizontal, "Watch now layout has no overflow at " + width + "x" + height);
    if (width >= 1100) assert.ok(g.panelWidth / width >= 0.39 && g.panelWidth / width <= 0.46, "desktop source panel ratio at " + width);
    await layer.locator(".mv-watch-back").click();
    await layer.waitFor({ state: "detached" });
  }
  assert.equal(errors.length, 0, "no page errors during season, episode and Watch now flow: " + errors.join("; "));
  await page.close();
  console.log("Season selector, cinematic episode shelf, Watch Now full-window panel, source metadata filters and navigation restoration assertions passed");
} finally {
  await browser.close();
}
