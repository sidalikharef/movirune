import { chromium } from "playwright";
import { gzipSync } from "node:zlib";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
const browser = await chromium.launch();
try {
  for (const app of ["desktop", "vidaa", "website"]) {
    const root = "apps/" + app + (app === "website" ? "/out" : "/dist");
    const files = readdirSync(root, { recursive: true })
      .map((f) => join(root, f))
      .filter((p) => statSync(p).isFile());
    const sum = (list) => list.reduce((n, f) => n + statSync(f).size, 0);
    const gzip = (list) =>
      list.reduce(
        (n, f) => n + gzipSync(readFileSync(f), { level: 9 }).length,
        0,
      );
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const loaded = new Set();
    await page.route("**/*", (r) => {
      const path = new URL(r.request().url()).pathname;
      const file = join(root, path.endsWith("/") ? path + "index.html" : path);
      if (!existsSync(file)) return r.abort();
      loaded.add(file);
      return r.fulfill({ path: file });
    });
    await page.goto("https://demo.test/");
    await page.locator("h1").first().waitFor();
    const home = await page.evaluate(async () => {
      const img = document.querySelector(".scene");
      if (img) await img.decode();
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      return performance.now();
    });
    await page.waitForTimeout(500);
    const js = [...loaded].filter((f) => f.endsWith(".js"));
    const cdp = await page.context().newCDPSession(page);
    const heap = await cdp.send("Runtime.getHeapUsage");
    const nav =
      app === "website"
        ? []
        : await page.evaluate(async (tv) => {
            const times = [];
            for (let i = 0; i < 20; i++) {
              const start = performance.now();
              if (tv)
                window.dispatchEvent(
                  new KeyboardEvent("keydown", {
                    key: i % 2 ? "ArrowLeft" : "ArrowRight",
                  }),
                );
              else
                document
                  .querySelector(
                    '[aria-label="' + (i % 2 ? "Home" : "Discover") + '"]',
                  )
                  .click();
              await new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              );
              if (
                tv
                  ? document.activeElement.textContent !==
                    (i % 2 ? "MP4" : "HLS")
                  : document.querySelector("h1").textContent !==
                    (i % 2 ? "Last Orbit" : "Discover")
              )
                throw Error("navigation failed");
              times.push(performance.now() - start);
            }
            return times.sort((a, b) => a - b);
          }, app === "vidaa");
    console.log(app, {
      total: sum(files),
      js: sum(files.filter((f) => f.endsWith(".js"))),
      css: sum(files.filter((f) => f.endsWith(".css"))),
      initial: sum(js),
      gzip: gzip(js),
      legacyGzip: gzip(
        files.filter((f) => f.includes("legacy") && f.endsWith(".js")),
      ),
      heap: heap.usedSize,
      home,
      nav95: nav[18],
      largest: js
        .map((f) => statSync(f).size)
        .sort((a, b) => b - a)
        .slice(0, 3),
    });
    await page.close();
  }
} finally {
  await browser.close();
}
