import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";

const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const failures = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => failures.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const path =
      "apps/desktop/dist-fixture" + (url.pathname === "/" ? "/fixture.html" : url.pathname);
    if (url.host !== "demo.test" || !existsSync(path)) {
      failures.push(url.href);
      return route.abort();
    }
    return route.fulfill({ path });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("movirune-cinematic-seeded")) {
      localStorage.setItem(
        "movirune:guest:pending",
        JSON.stringify({
          saved: [],
          hidden: [],
          progress: {
            "demo-2": {
              name: "Sunward",
              position: 30,
              duration: 114,
              completed: false,
            },
          },
          providers: [],
        }),
      );
      sessionStorage.setItem("movirune-cinematic-seeded", "1");
    }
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
  const capture = async (name) => {
    if (shots) await page.screenshot({ path: shots + "/" + name });
  };

  await page.goto("https://demo.test/");
  await heading("Last Orbit");
  await page.locator(".scene").evaluate((img) => img.decode());
  await page.getByRole("heading", { name: "Continue Watching", exact: true }).waitFor();
  const shelf = page.locator(".continue-watching");
  await shelf.getByText("Sunward", { exact: true }).waitFor();
  await page.getByText("1 min left", { exact: true }).first().waitFor();
  await page.locator(".floating-resume").waitFor();
  await page.locator(".floating-resume").getByText("Continue where you left off", { exact: true }).waitFor();
  await fits();
  await page.reload();
  await heading("Last Orbit");
  await page
    .locator(".continue-watching")
    .getByText("Sunward", { exact: true })
    .waitFor();
  await capture("cinematic-continue-watching.png");
  await capture("cinematic-home.png");
  await page.getByRole("button", { name: "Dismiss continue watching card" }).click();
  await page.locator(".floating-resume").waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("movirune:resume-card-dismissed")),
    '["demo-2"]',
  );
  await shelf.getByRole("button", { name: "Remove", exact: true }).click();
  await shelf.waitFor({ state: "detached" });
  await page.reload();
  await heading("Last Orbit");
  assert.equal(await page.locator(".continue-watching").count(), 0);
  assert.equal(await page.locator(".floating-resume").count(), 0);

  await click("View details");
  await heading("Last Orbit");
  await page.locator(".detail-hero").waitFor();
  await fits();
  await capture("cinematic-movie-details.png");
  await click("← Back to Home");
  await click("Feature Red Signal");
  await heading("Red Signal");
  await click("View details");
  await heading("Red Signal");
  await page.getByRole("radio", { name: "Season 2", exact: true }).click();
  await click("Next episode →");
  assert.equal(
    await button("2. Return Address").getAttribute("aria-pressed"),
    "true",
  );
  await fits();
  await capture("cinematic-series-details.png");
  await click("Home");
  await heading("Last Orbit");

  for (const width of [1920, 810, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await fits();
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator(".poster").first().scrollIntoViewIfNeeded();
  await page.locator(".poster").first().focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await capture("cinematic-tv-navigation.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  await heading("Last Orbit");

  await page.evaluate(() => {
    window.isTauri = true;
    window.playerActions = [];
    window.__mockPlayer = { active: false, paused: false, position: 10 };
    const local = {
      id: "local:test",
      name: "test.mp4",
      position: 0,
      duration: 0,
      completed: false,
    };
    window.__TAURI_INTERNALS__ = {
      invoke: async (name, args) => {
        if (name === "diagnostics") return { os: "linux" };
        if (name === "choose_local_file") return local;
        if (name === "play_local") {
          window.__mockPlayer.active = true;
          window.__mockPlayer.paused = false;
          window.__mockPlayer.position = 10;
          return true;
        }
        if (name === "local_media_progress") return null;
        if (name === "local_media_list") return [local];
        if (name === "local_media_delete") return null;
        if (name === "local_folders") return [];
        if (name === "local_scan_status")
          return {
            running: false,
            scanned: 0,
            indexed: 0,
            missing: 0,
            cancelled: false,
            message: "",
          };
        if (name === "guest_state") return null;
        if (name === "local_media_set_watched") return null;
        if (name === "playback") {
          const action = args.action;
          if (action !== "status") window.playerActions.push(action);
          if (action === "stop") window.__mockPlayer.active = false;
          if (action === "pause") window.__mockPlayer.paused = !window.__mockPlayer.paused;
          if (action === "mute") window.__mockPlayer.muted = !window.__mockPlayer.muted;
          if (typeof action === "object" && "seek" in action)
            window.__mockPlayer.position = action.seek;
          return window.__mockPlayer.active
            ? {
                embedded: false,
                tracks: [],
                subtitle_delay: 0,
                audio_delay: 0,
                buffered: 45,
                ao: "null",
                paused: window.__mockPlayer.paused,
                muted: !!window.__mockPlayer.muted,
                buffering: false,
                position: window.__mockPlayer.position,
                duration: 90,
                volume: 75,
                speed: 1,
                hw: "no",
                video: "h264",
                audio: "aac",
                width: 1280,
                height: 720,
                fps: 24,
                dropped: 0,
              }
            : null;
        }
        throw new Error("unexpected IPC " + name);
      },
    };
  });

  await click("Library");
  await click("Open local MP4");
  await button("Pause").waitFor();
  const controlsVisible = async () =>
    (await page.locator(".player-chrome").evaluate((el) => getComputedStyle(el).visibility)) ===
    "visible";
  assert.equal(await controlsVisible(), true);
  await capture("cinematic-player-controls.png");
  await page.waitForTimeout(2900);
  assert.equal(await controlsVisible(), false);
  await capture("cinematic-player-controls-hidden.png");
  const actionsBeforeMove = await page.evaluate(() => window.playerActions.length);
  await page.mouse.move(720, 450);
  await page.waitForTimeout(80);
  assert.equal(await controlsVisible(), true);
  assert.equal(
    await page.evaluate(() => window.playerActions.length),
    actionsBeforeMove,
  );
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await page.evaluate(() => window.playerActions.at(-1)), { seek: 20 });
  await click("Pause");
  assert.equal(await page.locator(".cinematic-pause").count(), 0);
  assert.equal(await button("Play").isVisible(), true);
  await page.waitForTimeout(3400);
  await page.locator(".cinematic-pause").waitFor();
  await page.locator(".cinematic-pause").getByText("You're watching", { exact: true }).waitFor();
  await page.locator(".cinematic-pause").getByText("test.mp4", { exact: true }).waitFor();
  assert.equal(await controlsVisible(), false);
  await capture("cinematic-paused-overlay.png");
  await page.mouse.move(700, 430);
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".cinematic-pause").count(), 0);
  assert.equal(await controlsVisible(), true);
  assert.equal(await page.evaluate(() => window.__mockPlayer.paused), true);
  await button("Play").waitFor();
  await capture("cinematic-paused-controls-restored.png");
  await page.waitForTimeout(3400);
  await page.locator(".cinematic-pause").waitFor();
  await page.mouse.move(710, 440);
  await page.waitForTimeout(100);
  await click("Play");
  assert.equal(await page.locator(".cinematic-pause").count(), 0);
  await page.waitForTimeout(2900);
  assert.equal(await controlsVisible(), false);
  await page.mouse.move(700, 400);
  await page.waitForTimeout(80);
  assert.equal(await controlsVisible(), true);
  await click("Stop");
  await button("Open local MP4").waitFor();
  await click("Open local MP4");
  await button("Pause").waitFor();
  await click("Pause");
  await page.getByText("Picture", { exact: true }).click();
  await page.waitForTimeout(3300);
  assert.equal(await page.locator(".cinematic-pause").count(), 0);
  assert.equal(await controlsVisible(), true);
  await page.getByText("Picture", { exact: true }).click();
  await page.mouse.move(720, 450);
  await click("Play");
  await click("Stop");
  await button("Open local MP4").waitFor();
  assert.equal(await page.locator(".player-chrome").count(), 0);
  await page.waitForTimeout(200);
  assert.deepEqual(failures, []);
  console.log("Cinematic experience checks passed");
} finally {
  await browser.close();
}
