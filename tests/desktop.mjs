import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 880 },
      reducedMotion: "reduce",
    });
    const failures = [];
    page.setDefaultTimeout(3500);
    page.on("pageerror", (e) => failures.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const path =
        "apps/desktop/dist-fixture" +
        (url.pathname === "/" ? "/fixture.html" : url.pathname);
      if (url.host !== "demo.test" || !existsSync(path)) {
        failures.push(url.href);
        return route.abort();
      }
      return route.fulfill({ path });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const fits = async () =>
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    await page.goto("https://demo.test/");
    await heading("Last Orbit");
    await page.locator(".scene").evaluate((img) => img.decode());
    await fits();
    if (process.env.CAPTURE)
      await page.screenshot({ path: "/tmp/cinema-" + width + ".png" });
    await click("+ Watchlist");
    await click("Feature Red Signal");
    await click("View details");
    await heading("Red Signal");
    await page.getByRole("radio", { name: "Season 2", exact: true }).click();
    await click("Next episode →");
    assert.equal(
      await button("2. Return Address").getAttribute("aria-pressed"),
      "true",
    );
    await page.getByText(/No playable sources/).waitFor();
    assert.equal(await button("Play").count(), 0);
    await fits();
    await click("Watchlist");
    await page.locator(".poster").click();
    await heading("Last Orbit");
    await click("Toggle navigation");
    await click("Settings");
    await page.getByLabel("Popular").uncheck();
    await page.reload();
    await heading("Last Orbit");
    assert.equal(await page.getByText("Popular", { exact: true }).count(), 0);
    await click("✓ Saved");
    await click("Watchlist");
    await page.getByText(/Save a title/).waitFor();
    await click("Search");
    await page.getByRole("searchbox").fill("japanese");
    await heading("1 title");
    await page.locator(".poster").click();
    await heading("June Express");
    await click("View sources");
    await page.getByText(/No playable sources/).waitFor();
    await fits();
    await click("Toggle navigation");
    await click("Diagnostics");
    await page.getByText("Browser preview").waitFor();
    if (width === 1440) {
      // Fixture exercises the presentation only. Rust tests drive actual mpv.
      await page.evaluate(() => {
        window.isTauri = true;
        window.playerActions = [];
        let active = false,
          paused = false;
        const local = { id: "local:test", name: "test.mp4", position: 0, duration: 0, completed: false };
        window.__TAURI_INTERNALS__ = {
          invoke: async (name, args) => {
            if (name === "diagnostics") return { os: "linux" };
            if (name === "choose_local_file") return local;
            if (name === "play_local") { active = true; return true; }
            if (name === "local_media_progress") return null;
            if (name === "local_media_list") return [local];
            if (name === "local_media_delete") return null;
            if (name === "local_folders") return [];
            if (name === "local_scan_status") return { running: false, scanned: 0, indexed: 0, missing: 0, cancelled: false, message: "" };
            if (name === "local_mp4") return (active = true);
            if (name !== "playback") throw Error("unexpected IPC " + name);
            if (args.action !== "status") window.playerActions.push(args.action);
            if (args.action === "stop") active = false;
            if (args.action === "pause") paused = !paused;
            return active
              ? { paused, position: 10, duration: 90, volume: 75, speed: 1 }
              : null;
          },
        };
      });
      await click("Library");
      await click("Open local MP4");
      await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
      await page.evaluate(() => { window.playerActions = []; });
      await click("Pause");
      await click("Playback settings");
      await click("16:9");
      await page.getByRole("button", { name: "Close playback settings", exact: true }).click();
      await click("Subtitles");
      await click("Open local subtitle file…");
      await page.locator('input[aria-label="Subtitle size"]').fill("48");
      await click("Cyan");
      await page.locator('input[aria-label="Subtitle position"]').fill("90");
      const actions = await page.evaluate(() => window.playerActions);
      for (const expected of ["pause", { aspect: 1 }, "loadSubtitle", { fontSize: 48 }, { subtitleColor: 2 }, { subtitlePosition: 90 }]) {
        assert.ok(actions.some((action) => JSON.stringify(action) === JSON.stringify(expected)), "missing player action " + JSON.stringify(expected));
      }
      await click("Play");
      await click("Back");
      await button("Open local MP4").waitFor();
    }
    assert.deepEqual(failures, []);
    await page.close();
    console.log(width, "passed");
  }
} finally {
  await browser.close();
}
