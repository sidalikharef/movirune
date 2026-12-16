import { chromium } from "playwright";
import fs from "node:fs";
import assert from "node:assert/strict";
const b = await chromium.launch();
try {
  const p = await b.newPage({ reducedMotion: "reduce" });
  const root = "apps/website/out";
  const urls = [
    ...fs
      .readFileSync(root + "/sitemap.xml", "utf8")
      .matchAll(/<loc>(.*?)<\/loc>/g),
  ].map((m) => m[1]);
  assert.equal(urls.length, 20);
  assert(
    fs
      .readFileSync(root + "/robots.txt", "utf8")
      .includes(new URL("/sitemap.xml", urls[0]).href),
  );
  await p.route("**/*", (r) => {
    const path = new URL(r.request().url()).pathname;
    const file = root + path + (path.endsWith("/") ? "index.html" : "");
    return fs.existsSync(file)
      ? r.fulfill({ path: file })
      : r.fulfill({ status: 404 });
  });
  for (let width of [1440, 390]) {
    await p.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    for (let url of urls) {
      await p.goto(url);
      assert.equal(await p.locator("h1").count(), 1);
      assert.equal(
        await p.locator("link[rel=canonical]").getAttribute("href"),
        url,
      );
      assert(await p.locator('meta[property="og:image"]').count());
      assert.equal(await p.locator("script[src]").count(), 0);
      if (url === urls[0]) {
        const schema = JSON.parse(
          await p.locator('script[type="application/ld+json"]').textContent(),
        );
        assert.deepEqual(
          schema.map((s) => s["@type"]),
          ["WebSite", "SoftwareApplication"],
        );
      }
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        url + width,
      );
      for (let a of await p
        .locator("a")
        .evaluateAll((as) => as.map((a) => a.getAttribute("href")))) {
        if (a.startsWith("/")) assert(fs.existsSync(root + a), a);
      }
      if (url === urls[0]) {
        if (process.env.CAPTURE)
          await p.screenshot({ path: "/tmp/cine-site-" + width + ".png" });
        assert.equal(
          await p
            .locator(".tv")
            .evaluate((e) => getComputedStyle(e).animationName),
          "none",
        );
        await p.keyboard.press("Tab");
        assert(await p.evaluate(() => document.activeElement.tagName === "A"));
      }
    }
    console.log(width, "passed");
  }
} finally {
  await b.close();
}
