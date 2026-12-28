import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const baseline = process.env.MOVIRUNE_BASELINE === "1";
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const pause = ms => new Promise(r => setTimeout(r, ms));
const fixture = (i, title = "Synthetic film " + i) => ({
  id: "tmdb:movie:" + i, Name: title, Date: "2024-01-01", Language: "en", Overview: "Fictional title", Rating: 7, Runtime: 100,
  Poster: "/poster-" + i + ".jpg", Backdrop: "/backdrop-" + i + ".jpg", Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: []
});
const samples = [];
try {
  for (const motion of ["no-preference", "reduce"]) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: motion });
    const page = await context.newPage();
    const errors = [], queries = [];
    let releaseDelayedSeries;
    const delayedSeries = new Promise(resolve => { releaseDelayedSeries = resolve; });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.hostname === "app.test") {
        const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + url.pathname);
        if (!path.startsWith(dist + "/") || !existsSync(path)) return route.fulfill({ status: 404, body: "" });
        return route.fulfill({ path });
      }
      if (url.hostname === "image.tmdb.org") {
        const width = url.pathname.includes("/w185/") ? 185 : url.pathname.includes("/w1280/") ? 1280 : 342;
        return route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + Math.round(width * 1.5) + '"><rect width="100%" height="100%" fill="#4e3869"/></svg>' });
      }
      if (url.hostname === "api.test") {
        if (url.pathname.endsWith("/discovery")) {
          const q = route.request().postDataJSON();
          if (q.feed === "search") {
            queries.push(q);
            const isTv = q.kind === "tv";
            if (!baseline && q.query === "New" && isTv) await delayedSeries;
            else await pause(q.query === "Old" || isTv ? 980 : 60);
            return route.fulfill({ json: { Items: [fixture(isTv ? 702 : 701, q.query + (isTv ? " series" : " film"))], More: false } }).catch(() => {});
          }
          await pause(40); return route.fulfill({ json: { Items: Array.from({length: 24}, (_, i) => fixture(i + 1)), More: false } }).catch(() => {});
        }
        if (url.pathname.includes("person")) return route.fulfill({ json: [] });
        return route.fulfill({ json: { ok: true } });
      }
      return route.abort();
    });
    await page.goto("https://app.test/");
    await page.getByRole("button", { name: /Continue as guest/i }).click();
    await page.locator(".mv-loading-screen").waitFor({ state: "hidden" });
    const search = page.getByRole("button", { name: "Search", exact: true });
    await page.evaluate(() => document.addEventListener("click", () => { window.__searchClick = performance.now(); }, { capture: true, once: true }));
    await search.click();
    const field = page.getByLabel("Search movies, series and people");
    await field.waitFor();
    const focus = await field.evaluate(el => ({ focused: document.activeElement === el, ms: Math.round(performance.now() - window.__searchClick) }));
    if (!baseline) assert(focus.focused, "navigation focuses the input immediately");
    if (!focus.focused) await field.click();
    await page.locator(".mv-poster-wall img").first().waitFor();
    await pause(150);
    const wall = await page.locator(".mv-poster-wall").evaluate(el => ({
      images: el.querySelectorAll("img").length,
      animations: el.getAnimations({ subtree: true }).filter(a => a.playState === "running").length,
      decodedPixels: [...el.querySelectorAll("img")].reduce((sum,img) => sum + img.naturalWidth * img.naturalHeight, 0)
    }));
    if (!baseline) {
      assert(wall.images <= 16, "bounded decorative image count");
      assert.equal(wall.animations, motion === "reduce" ? 0 : 1, "one idle transform layer; reduced motion is static");
      assert.equal(await page.locator(".mv-poster-wall").evaluate(el => getComputedStyle(el).pointerEvents), "none");
      const compatibility = await page.locator(".mv-poster-wall").evaluate(async el => {
        el.classList.add("is-compatibility");
        const upper = el.querySelector(".mv-wall-strip:first-child");
        const lower = el.querySelector(".mv-wall-strip:last-child");
        const result = { grid: getComputedStyle(el.querySelector(".mv-wall-grid")).animationName, upper: getComputedStyle(upper).animationName, lower: getComputedStyle(lower).animationName };
        const animations = el.getAnimations({ subtree: true });
        if (animations.length) {
          const animation = animations[0];
          animation.pause();
          animation.currentTime = 0;
          const x0 = lower.getBoundingClientRect().x;
          animation.currentTime = 10000;
          result.travel = Math.abs(lower.getBoundingClientRect().x - x0);
          animation.play();
        }
        el.classList.add("is-paused");
        result.paused = getComputedStyle(lower).animationPlayState;
        el.classList.remove("is-paused", "is-compatibility");
        return result;
      });
      assert.equal(compatibility.grid, "none", "native compatibility path does not animate the large wall");
      assert.equal(compatibility.upper, "none", "upper poster strip stays static");
      assert.equal(compatibility.lower, motion === "reduce" ? "none" : "mvWallStripDrift", "native compatibility animates one real poster strip visibly");
      if (motion !== "reduce") {
        assert(compatibility.travel >= 30, "visible poster tiles move on compatibility path");
        assert.equal(compatibility.paused, "paused", "hidden document pauses the strip");
      }
    }
    const system = await browser.newBrowserCDPSession();
    const sampleProcesses = async () => {
      const { processInfo } = await system.send("SystemInfo.getProcessInfo");
      let rssKb = 0, found = 0;
      for (const process of processInfo) {
        try {
          const status = readFileSync("/proc/" + process.id + "/status", "utf8");
          const rss = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]);
          if (Number.isFinite(rss)) { rssKb += rss; found++; }
        } catch { /* optional Linux metrics */ }
      }
      return { cpuSeconds: processInfo.reduce((sum, p) => sum + p.cpuTime, 0), rssKb: found ? rssKb : null };
    };
    const idleStart = await sampleProcesses(), idleTime = Date.now();
    await pause(1000);
    const idleEnd = await sampleProcesses();
    const idleCpuPct = Math.round(1000 * (idleEnd.cpuSeconds - idleStart.cpuSeconds) / ((Date.now() - idleTime) / 1000)) / 10;
    await system.detach();
    const before = await field.boundingBox();
    const queryStart = Date.now();
    await field.pressSequentially("New", { delay: 25 });
    await page.getByRole("button", { name: "Open New film", exact: true }).waitFor({ timeout: 3000 });
    const firstResultMs = Date.now() - queryStart;
    const after = await field.boundingBox();
    if (!baseline) {
      assert(Math.abs(before.y - after.y) < 2, "typing does not move the search field");
      assert.equal(await page.getByRole("button", { name: "Open New series", exact: true }).count(), 0, "fast movie feed appears before the delayed series feed");
      assert.equal(await page.locator(".mv-poster-wall").count(), 0, "background animation unmounts during results");
    }
    releaseDelayedSeries();
    await page.getByRole("button", { name: "Open New series", exact: true }).waitFor();
    if (!baseline) assert.equal(await page.locator(".mv-results .mv-grid .mv-poster-open").first().getAttribute("aria-label"), "Open New film", "late feed cannot move visible cards");
    await field.fill("Old");
    await page.waitForTimeout(390);
    await field.fill("Fresh");
    await page.getByRole("button", { name: "Open Fresh film", exact: true }).waitFor();
    await page.getByRole("button", { name: "Open Fresh series", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Open Old/ }).count(), 0, "cancelled query cannot overwrite results");
    await page.getByRole("button", { name: "Clear search" }).click();
    if (!baseline) assert.equal(await field.evaluate(el => document.activeElement === el), true, "clear keeps focus");
    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await page.keyboard.press("Control+k");
    await field.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search movies, series and people");
    assert.deepEqual(errors, []);
    samples.push({ motion, focus, wall, fieldShiftPx: Math.round(after.y - before.y), firstResultMs, idleCpuPct, browserRssKb: idleEnd.rssKb, searches: queries.length });
    await context.close();
  }
  console.log(JSON.stringify(samples, null, 2));
} finally { await browser.close(); }
