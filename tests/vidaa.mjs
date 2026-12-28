import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
const fixture = process.env.MOVIRUNE_TEST_MP4;
assert(fixture && fs.existsSync(fixture), "Supply a local five-second MP4");
const browser = await chromium.launch({
  executablePath: process.env.MOVIRUNE_TEST_CHROMIUM || undefined,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("http://vidaa.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const file =
      path === "/media/test.mp4"
        ? fixture
        : "apps/vidaa/dist" + (path === "/" ? "/index.html" : path);
    if (file === fixture) {
      const bytes = fs.readFileSync(file);
      const offset = Number(
        route
          .request()
          .headers()
          .range?.match(/bytes=(\d+)/)?.[1] || 0,
      );
      return route.fulfill({
        status: 206,
        contentType: "video/mp4",
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}`,
        },
        body: bytes.subarray(offset),
      });
    }
    return fs.existsSync(file)
      ? route.fulfill({ path: file })
      : route.fulfill({ status: 404 });
  });
  await page.goto("http://vidaa.test/?diagnostics=1");
  await page.locator("button:focus").waitFor();
  await page.evaluate(() => {
    window.focusLog = [];
    document.addEventListener("focusin", (event) => {
      if (event.target instanceof HTMLButtonElement)
        window.focusLog.push(event.target.textContent);
    });
  });
  for (const key of [
    "ArrowRight",
    "ArrowRight",
    "Enter",
    "Escape",
    "ArrowLeft",
    "Enter",
    "Backspace",
    "ArrowLeft",
    "Enter",
  ])
    await page.keyboard.press(key);
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 1.3,
  );
  assert.deepEqual(await page.evaluate(() => window.focusLog), [
    "HLS",
    "Diagnostics",
    "Back",
    "Diagnostics",
    "HLS",
    "Play / Pause",
    "HLS",
    "MP4",
    "Play / Pause",
  ]);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("video").paused);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "MP4" }).waitFor();
  assert.equal(await page.locator("button:focus").innerText(), "MP4");
  await page.evaluate(() => {
    document.addEventListener(
      "seeked",
      (event) => {
        if (
          event.target instanceof HTMLVideoElement &&
          event.target.currentTime > 1
        )
          document.body.dataset.resumed = "yes";
      },
      true,
    );
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.body.dataset.resumed === "yes");
  console.log("TV navigation, MP4 and resume passed");
} finally {
  await browser.close();
}
