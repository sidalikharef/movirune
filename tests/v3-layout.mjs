import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8S8AAAAASUVORK5CYII=", "base64");
const media = (id, name, poster = "/poster.jpg", backdrop = "/backdrop.jpg") => ({
  id: "tmdb:movie:" + id, Name: name, Date: "2024-03-01", Language: "en", Overview: "A carefully framed story with real metadata for layout validation.", Rating: 8.1, Runtime: 118,
  Poster: poster, Backdrop: backdrop, Logo: "", Genres: ["Drama", "Science Fiction"], Cast: null, Crew: null, Trailers: [], Seasons: [], Episodes: [], Related: [],
});
const details = {
  ...media(1, "Moonlight"),
  Cast: [
    { ID: 11, Name: "Adaeze Okoye", Role: "Mara", Profile: "/actor1.jpg" },
    { ID: 12, Name: "Julian Alejandro Montenegro", Role: "Commander Sol", Profile: "/actor2.jpg" },
    { ID: 13, Name: "Mei Lin", Role: "Dr. Chen", Profile: "" },
  ],
  CrewCredits: [{ ID: 21, Name: "Sofia Laurent", Role: "Director", Profile: "/crew.jpg" }],
  Trailers: [{ Name: "Official Trailer", Key: "dQw4w9WgXcQ", Site: "YouTube", Language: "en", Official: true }],
  Related: [media(2, "Afterlight")],
};
const browser = await chromium.launch();
try {
  for (const [width, height] of [[800, 600], [1100, 720], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("https://app.test/**", (route) => {
      const url = new URL(route.request().url());
      const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
      if (!existsSync(path)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ path });
    });
    await page.route("https://image.tmdb.org/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
    await page.route("https://api.test/v1/**", async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      if (url.pathname === "/v1/login" && method === "POST") return route.fulfill({ json: { access: "a", refresh: "r" } });
      if (url.pathname === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
      if (url.pathname === "/v1/profiles" && method === "GET") return route.fulfill({ json: [{ id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: true }] });
      if (url.pathname.endsWith("/sync")) return route.fulfill({ json: { entries: [], more: false, cursor: 0 } });
      if ((url.pathname === "/v1/public/discovery" || url.pathname.endsWith("/discovery")) && method === "POST") {
        const body = route.request().postDataJSON();
        if (body.feed === "details") return route.fulfill({ json: { Items: [details], More: false } });
        return route.fulfill({ json: { Items: [media(1, "Moonlight"), media(2, "Afterlight"), media(3, "Horizon"), media(4, "Signal"), media(5, "Nightfall"), media(6, "Tomorrow")], More: false } });
      }
      if (url.pathname.startsWith("/v1/public/person/")) return route.fulfill({ json: {
      id: "tmdb:person:11", name: "Adaeze Okoye", profile: "/actor1.jpg", birthday: "1980-04-12", placeOfBirth: "Lagos, Nigeria", knownForDepartment: "Acting",
      biography: "Adaeze is an acclaimed performer known for building deeply human characters across film, television and voice work.\n\nHer career spans independent cinema, international series and animated features, with a focus on nuanced storytelling and collaborative craft.\n\nShe has received recognition for leading roles and continues to support emerging filmmakers through mentorship and community workshops.",
      credits: [
        { id: "tmdb:movie:1", name: "Moonlight", date: "2024-03-01", poster: "/poster.jpg", backdrop: "/backdrop.jpg", mediaType: "movie", character: "Mara", popularity: 90, rating: 8.1 },
        { id: "tmdb:tv:2", name: "Horizon", date: "2023-01-01", poster: "/poster.jpg", backdrop: "/backdrop.jpg", mediaType: "tv", character: "Captain", popularity: 80, rating: 7.8 },
        { id: "tmdb:tv:3", name: "Anime Tale", date: "2022-01-01", poster: "/poster.jpg", backdrop: "", mediaType: "tv", character: "Voice", popularity: 70, rating: 8.5, anime: true },
        { id: "tmdb:movie:4", name: "Directed Story", date: "2021-01-01", poster: "/poster.jpg", backdrop: "", mediaType: "movie", job: "Director", department: "Directing", popularity: 60, rating: 7.4 },
      ],
    } });
      if (url.pathname.endsWith("/preferences") || url.pathname.endsWith("/watchlist") || url.pathname.endsWith("/history") || url.pathname.endsWith("/continue")) return route.fulfill({ json: [] });
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto("https://app.test/");
    await page.locator('input[autocomplete="username"]').fill("owner@example.org");
    await page.locator('input[autocomplete="current-password"]').fill("secret-long-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Who's watching?" }).waitFor();
    await page.getByRole("button", { name: /Alex/ }).click();
    await page.getByText("Enter your PIN", { exact: true }).waitFor();
    assert.equal(await page.locator(".mv-pin-real").count(), 1, "unlock uses one real PIN input");
    assert.equal(await page.locator(".mv-pin-cells input").count(), 1, "visual cells are not editable inputs");
    const pinInput = page.locator(".mv-pin-real");
    await pinInput.focus();
    await page.keyboard.type("7");
    await page.keyboard.type("0");
    await page.keyboard.press("Backspace");
    const activeTagAfterBackspace = await page.evaluate(() => document.activeElement?.classList.contains("mv-pin-real"));
    assert.ok(activeTagAfterBackspace, "PIN input keeps focus across typing and backspace");
    assert.equal(await pinInput.inputValue(), "7", "PIN backspace edits the single input");
    await page.keyboard.type("458");
    await page.getByRole("button", { name: "View details", exact: true }).waitFor();
    await page.getByRole("button", { name: "View details", exact: true }).click();
    await page.getByRole("heading", { name: "Cast", exact: true }).waitFor();
    assert.equal(await page.locator(".mv-app").count(), 1);
    const headerBounds = async () => page.evaluate(() => {
      const box = (selector) => { const node = document.querySelector(selector); if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const logo = box(".mv-sidebar-brand .mv-logo-mark");
      const wordmark = box(".mv-sidebar-brand .mv-logo > span");
      const toggle = box(".mv-sidebar-toggle");
      const overlaps = (a, b) => a && b && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
      return { logo, wordmark, toggle, overlap: overlaps(logo, toggle) || overlaps(wordmark, toggle), toggleArea: toggle ? Math.min(toggle.width, toggle.height) : 0 };
    });
    const initialHeader = await headerBounds();
    assert.ok(initialHeader.logo && initialHeader.toggle, "sidebar logo and toggle exist");
    assert.ok(!initialHeader.overlap, "collapse button must not overlap logo or wordmark");
    assert.ok(initialHeader.toggleArea >= 32, "collapse button has a 32px+ interaction target");
    const beforeToggle = await page.evaluate(() => {
      const sidebar = document.querySelector(".mv-sidebar").getBoundingClientRect();
      const main = document.querySelector(".mv-main").getBoundingClientRect();
      const cards = [...document.querySelectorAll(".mv-cast .mv-person")].map((node) => {
        const box = node.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width };
      });
      const art = [...document.querySelectorAll(".mv-cast .mv-person-art")].map((node) => {
        const box = node.getBoundingClientRect();
        return box.width / box.height;
      });
      const overlap = cards.some((a, i) => cards.some((b, j) => i < j && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1));
      return {
        sidebarWidth: sidebar.width,
        noSidebarOverlap: sidebar.right <= main.left + 1 || sidebar.left >= main.right - 1,
        noOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
        overlap, cards, art,
        arrows: document.querySelectorAll(".mv-rail-arrow").length,
      };
    });
    assert.ok(beforeToggle.noSidebarOverlap, "sidebar must not intersect main content at " + width);
    assert.ok(beforeToggle.noOverflow, "application must not horizontally overflow at " + width);
    assert.ok(!beforeToggle.overlap, "cast cards must not overlap at " + width);
    assert.ok(beforeToggle.cards.length >= 3 && beforeToggle.cards.every((card) => card.width >= 120), "cast cards keep readable width");
    assert.ok(beforeToggle.art.every((ratio) => Math.abs(ratio - 0.75) < 0.08), "cast portraits maintain 3:4 ratio");
    assert.ok(beforeToggle.arrows >= 2, "shelves include navigation arrows");
    const castHeights = await page.locator(".mv-cast .mv-person").evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
    assert.ok(castHeights.every((height) => Math.abs(height - castHeights[0]) < 1.5), "cast cards have identical heights");
    if (await page.locator(".mv-app.sidebar-expanded").count()) {
      const wordmark = await page.locator(".mv-sidebar-brand .mv-logo > span").evaluate((node) => ({ text: node.textContent, clipped: node.scrollWidth > node.clientWidth + 1, width: node.getBoundingClientRect().width }));
      assert.equal(wordmark.text, "Movirune");
      assert.ok(!wordmark.clipped, "expanded sidebar shows full Movirune wordmark");
    }
    const backdropCheck = await page.evaluate(() => {
      const img = document.querySelector(".mv-backdrop-image");
      if (!img) return { ok: true };
      const rect = img.getBoundingClientRect();
      const natural = img.naturalWidth / img.naturalHeight;
      const rendered = rect.width / rect.height;
      return { ok: Math.abs(natural - rendered) < 0.06 && !img.src.includes("/poster.jpg"), natural, rendered, src: img.src };
    });
    assert.ok(backdropCheck.ok, "cinematic backdrop preserves image aspect ratio");
    const alignment = await page.evaluate(() => {
      const hero = document.querySelector(".mv-backdrop")?.closest("section");
      const heading = document.querySelector(".mv-cast-section h2, .mv-detail-page .mv-section h2, .mv-row h2");
      if (!hero || !heading) return true;
      const heroBox = hero.getBoundingClientRect();
      const headingBox = heading.getBoundingClientRect();
      const heroStyle = getComputedStyle(hero);
      const heroStart = heroBox.left + parseFloat(heroStyle.paddingLeft);
      return Math.abs(heroStart - headingBox.left) <= 2;
    });
    assert.ok(alignment, "hero and section content share the same starting gutter");
    const poster = page.locator(".mv-poster").first();
    if (await poster.count()) {
      await poster.scrollIntoViewIfNeeded();
      const boundsBefore = await poster.boundingBox();
      await poster.hover();
      await page.waitForTimeout(200);
      const boundsAfter = await poster.boundingBox();
      assert.ok(boundsBefore && boundsAfter && Math.abs(boundsBefore.x - boundsAfter.x) < 0.5 && Math.abs(boundsBefore.y - boundsAfter.y) < 0.5 && Math.abs(boundsBefore.width - boundsAfter.width) < 0.5 && Math.abs(boundsBefore.height - boundsAfter.height) < 0.5, "poster hover never changes card bounds");
    }
    if (width === 1100) assert.ok(beforeToggle.sidebarWidth >= 210, "large window starts with expanded sidebar");
    if (width === 800) assert.ok(beforeToggle.sidebarWidth <= 80, "compact window starts with collapsed sidebar");
    const toggle = page.getByRole("button", { name: /sidebar$/i }).last();
    const prefix = await toggle.getAttribute("aria-label");
    await toggle.click();
    await page.waitForTimeout(260);
    const toggled = await page.evaluate(() => {
      const sidebar = document.querySelector(".mv-sidebar").getBoundingClientRect();
      const main = document.querySelector(".mv-main").getBoundingClientRect();
      return { width: sidebar.width, ok: sidebar.right <= main.left + 1 || sidebar.left >= main.right - 1 };
    });
    assert.ok(toggled.width > 100 || toggled.width < 80, "toggle changes sidebar width");
    assert.ok(toggled.ok, "toggled sidebar does not overlap content");
    const toggledHeader = await headerBounds();
    assert.ok(!toggledHeader.overlap, "toggled sidebar header elements must not overlap");
    const scrollBefore = await page.locator(".mv-sidebar").evaluate((node) => node.getBoundingClientRect().top);
    await page.locator(".mv-main").evaluate((node) => node.scrollTo(0, 420));
    await page.waitForTimeout(80);
    const scrollAfter = await page.locator(".mv-sidebar").evaluate((node) => node.getBoundingClientRect().top);
    const scrollTop = await page.locator(".mv-main").evaluate((node) => node.scrollTop);
    assert.ok(scrollTop > 0, "main content area scrolls independently");
    assert.ok(Math.abs(scrollAfter - scrollBefore) <= 1, "sidebar remains stationary while content scrolls");
    assert.equal(errors.length, 0, "no page errors: " + errors.join("; "));
    assert.ok(prefix);
    await page.close();
  }
  const guest = await browser.newPage({ viewport: { width: 1100, height: 720 }, reducedMotion: "reduce" });
  await guest.route("https://app.test/**", (route) => {
    const url = new URL(route.request().url());
    const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
  });
  await guest.route("https://image.tmdb.org/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
  await guest.route("https://api.test/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/v1/public/discovery") {
      const body = route.request().postDataJSON();
      return route.fulfill({ json: { Items: body.feed === "details" ? [details] : [media(1, "Moonlight"), media(2, "Afterlight"), media(3, "Horizon"), media(4, "Signal"), media(5, "Nightfall"), media(6, "Tomorrow")], More: false } });
    }
    if (url.pathname.startsWith("/v1/public/person/")) return route.fulfill({ json: {
      id: "tmdb:person:11", name: "Adaeze Okoye", profile: "/actor1.jpg", birthday: "1980-04-12", placeOfBirth: "Lagos, Nigeria", knownForDepartment: "Acting",
      biography: "Adaeze is an acclaimed performer known for building deeply human characters across film, television and voice work.\n\nHer career spans independent cinema, international series and animated features, with a focus on nuanced storytelling and collaborative craft.\n\nShe has received recognition for leading roles and continues to support emerging filmmakers through mentorship and community workshops.",
      credits: [
        { id: "tmdb:movie:1", name: "Moonlight", date: "2024-03-01", poster: "/poster.jpg", backdrop: "/backdrop.jpg", mediaType: "movie", character: "Mara", popularity: 90, rating: 8.1 },
        { id: "tmdb:tv:2", name: "Horizon", date: "2023-01-01", poster: "/poster.jpg", backdrop: "/backdrop.jpg", mediaType: "tv", character: "Captain", popularity: 80, rating: 7.8 },
        { id: "tmdb:tv:3", name: "Anime Tale", date: "2022-01-01", poster: "/poster.jpg", backdrop: "", mediaType: "tv", character: "Voice", popularity: 70, rating: 8.5, anime: true },
        { id: "tmdb:movie:4", name: "Directed Story", date: "2021-01-01", poster: "/poster.jpg", backdrop: "", mediaType: "movie", job: "Director", department: "Directing", popularity: 60, rating: 7.4 },
      ],
    } });
    return route.fulfill({ json: { ok: true } });
  });
  await guest.goto("https://app.test/");
  await guest.getByRole("button", { name: /Continue as guest/ }).click();
  await guest.getByRole("button", { name: "View details", exact: true }).waitFor();
  await guest.waitForFunction(() => document.querySelectorAll(".mv-poster-quick-btn").length > 2);
  const iconGeometry = await guest.evaluate(() => [...document.querySelectorAll(".mv-sidebar-toggle, .mv-icon-btn, .mv-shelf-nav .mv-rail-arrow, .mv-poster-quick-btn")].filter((node) => { const rect = node.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(node).display !== "none"; }).map((node) => { const box = node.getBoundingClientRect(); const svg = node.querySelector("svg"); const icon = svg?.getBoundingClientRect(); return { cls: node.className, bw: box.width, bh: box.height, sw: icon?.width ?? 0, sh: icon?.height ?? 0, dx: icon ? Math.abs((box.left + box.width / 2) - (icon.left + icon.width / 2)) : 99, dy: icon ? Math.abs((box.top + box.height / 2) - (icon.top + icon.height / 2)) : 99 }; }));
  assert.ok(iconGeometry.length >= 3, "icon controls rendered for geometry audit");
  for (const item of iconGeometry) {
    assert.ok(Math.abs(item.bw - 36) <= 0.5 && Math.abs(item.bh - 36) <= 0.5, "icon control is exactly 36x36: " + item.cls + " " + item.bw + "x" + item.bh);
    assert.ok(Math.abs(item.sw - 18) <= 0.5 && Math.abs(item.sh - 18) <= 0.5, "icon SVG is exactly 18x18: " + item.cls + " " + item.sw + "x" + item.sh);
    assert.ok(item.dx <= 0.5 && item.dy <= 0.5, "icon center stays within 0.5px of button center: " + item.cls + " dx=" + item.dx + " dy=" + item.dy);
  }
  await guest.getByRole("button", { name: "View details", exact: true }).click();
  await guest.getByRole("heading", { name: "Cast", exact: true }).waitFor();
  await guest.getByRole("button", { name: "Add to watchlist", exact: true }).click();
  await guest.getByRole("button", { name: /Adaeze Okoye/ }).click();
  await guest.getByRole("heading", { name: "Adaeze Okoye", exact: true }).waitFor();
  await guest.getByRole("button", { name: "Read more" }).click();
  await guest.getByRole("button", { name: "Read less" }).waitFor();
  assert.ok(await guest.getByText("Biography source: TMDB").count() > 0, "expanded biography keeps attribution");
  assert.equal(await guest.locator(".mv-person-details-page .mv-backdrop").count(), 0, "person page does not reuse movie backdrop");
  const personPortraitRatio = await guest.locator(".mv-person-portrait-photo").evaluate((node) => { const box = node.getBoundingClientRect(); return box.width / box.height; });
  assert.ok(Math.abs(personPortraitRatio - 2 / 3) < 0.03, "person portrait keeps 2:3 aspect ratio");
  await guest.locator(".mv-person-filter-row .mv-result-tabs button", { hasText: "Anime" }).click();
  await guest.locator(".mv-person-filmography").getByText("Anime Tale", { exact: true }).waitFor();
  assert.equal(await guest.locator(".mv-person-filmography").getByText("Horizon", { exact: true }).count(), 0, "filmography anime filter hides non-anime credits");
  assert.ok(await guest.getByRole("button", { name: "Sign in" }).count() > 0, "guest surfaces retain a sign-in path");
  await guest.getByRole("button", { name: "My Library", exact: true }).click();
  await guest.getByRole("tab", { name: /Watchlist/ }).click();
  await guest.getByText("Moonlight", { exact: true }).last().waitFor();
  assert.ok(!(await guest.locator("body").innerText()).includes("tmdb:"), "saved library cards never expose canonical IDs");
  await guest.locator(".mv-sidebar nav button", { hasText: "Search" }).click();
  await guest.getByLabel("Search movies, series and people").fill("Solo");
  const clearCenter = await guest.getByRole("button", { name: "Clear search" }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector("svg").getBoundingClientRect();
    return { dx: Math.abs((box.left + box.width / 2) - (icon.left + icon.width / 2)), dy: Math.abs((box.top + box.height / 2) - (icon.top + icon.height / 2)), size: Math.min(box.width, box.height) };
  });
  assert.ok(clearCenter.dx <= 0.5 && clearCenter.dy <= 0.5, "icon button SVG stays within 0.5px of center");
  assert.ok(Math.abs(clearCenter.size - 36) <= 0.5, "icon button is exactly 36x36");
  await guest.close();
  console.log("V3 shell, cast, shelf, responsive and guest metadata flow assertions passed");
} finally {
  await browser.close();
}
