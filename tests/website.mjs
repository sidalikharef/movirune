import { chromium, webkit } from "playwright";
import fs from "node:fs";
import assert from "node:assert/strict";
const engine = process.env.WEBSITE_BROWSER === "webkit" ? webkit : chromium;
const b = await engine.launch(process.env.WEBSITE_CHROMIUM_EXECUTABLE ? { executablePath: process.env.WEBSITE_CHROMIUM_EXECUTABLE } : {});
try {
  const p = await b.newPage({ reducedMotion: "reduce" });
  const root = "apps/website/out";
  const urls = [
    ...fs
      .readFileSync(root + "/sitemap.xml", "utf8")
      .matchAll(/<loc>(.*?)<\/loc>/g),
  ].map((m) => m[1]);
  assert.equal(urls.length, 22);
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
      for (const src of await p.locator("script[src]").evaluateAll(els => els.map(el => el.getAttribute("src")))) {
        const script = new URL(src, url);
        assert.equal(script.origin, new URL(url).origin, "third-party script forbidden");
        assert.match(script.pathname, /^\/_astro\/[A-Za-z0-9_.-]+\.js$/, "only Astro-bundled local scripts are allowed");
        assert(fs.existsSync(root + script.pathname));
      }
      if (url === urls[0]) {
        const schema = JSON.parse(
          await p.locator('script[type="application/ld+json"]').textContent(),
        );
          assert.deepEqual(
            schema.map((s) => s["@type"]),
            ["Organization", "SoftwareApplication"],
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
        if (a.startsWith("/")) {
          const target = new URL(a, url);
          const path = root + target.pathname;
          assert(fs.existsSync(path), a);
          if (target.hash && target.pathname.endsWith("/")) {
            const html = fs.readFileSync(path + "index.html", "utf8");
            assert(html.includes('id="' + decodeURIComponent(target.hash.slice(1)) + '"'), a);
          }
        }
      }
      if (url === urls[0]) {
        if (process.env.CAPTURE)
          await p.screenshot({ path: "/tmp/cine-site-" + width + ".png" });
        await p.keyboard.press("Tab");
        assert(await p.evaluate(() => document.activeElement.tagName === "A"));
      }
    }
    console.log(width, "passed");
  }

  // A no-horizontal-scroll assertion alone misses the mobile flex-row
  // regression: both hero children were shrunk to half the viewport.
  const home = urls[0];
  for (const width of [320, 375, 390, 430, 767]) {
    const phone = await b.newPage({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    await phone.route("**/*", (r) => {
      const path = new URL(r.request().url()).pathname;
      const file = root + path + (path.endsWith("/") ? "index.html" : "");
      return fs.existsSync(file)
        ? r.fulfill({ path: file })
        : r.fulfill({ status: 404 });
    });
    await phone.goto(home);
    const m = await phone.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom };
      };
      const titleLine = [...document.querySelectorAll(".cine-title-line")].map((el) => ({
        h: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
      }));
      const ctas = [...document.querySelectorAll(".cine-ctas .button")].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, w: r.width, h: r.height };
      });
      return {
        viewport: innerWidth,
        scroll: document.documentElement.scrollWidth,
        inner: box(".cine-hero-inner"),
        footer: box(".cine-hero-bottom"),
        eyebrow: box(".cine-eyebrow"),
        poster: box(".cine-poster-feature"),
        titleLine,
        ctas,
        categoryHeights: [...document.querySelectorAll(".category-band")].map((el) => el.getBoundingClientRect().height),
        reduced: getComputedStyle(document.querySelector(".poster-track")).animationName,
      };
    });
    assert.equal(m.viewport, width, "layout viewport");
    assert(m.scroll <= width, "mobile page has horizontal overflow");
    for (const child of [m.inner, m.footer]) {
      assert(child.x >= 15 && child.x <= 30, `${width}: missing side gutter`);
      assert(child.w >= width - 54, `${width}: hero shrank to ${child.w}px`);
    }
    assert(m.inner.bottom <= m.footer.y + 1, "hero footer overlaps copy");
    assert(m.eyebrow.h < 66, `${width}: oversized status pill`);
    assert(m.titleLine.every((l) => l.h <= l.lineHeight * 1.2), `${width}: headline wraps unexpectedly`);
    assert(m.ctas.every((c) => Math.abs(c.x - m.inner.x) <= 1 && Math.abs(c.w - m.inner.w) <= 1 && c.h >= 44 && c.h <= 72), `${width}: CTA too narrow or clipped`);
    assert(m.poster.w <= 220 && m.poster.w <= width * 0.7, "intro artwork too large");
    assert(m.categoryHeights.every((h) => h > 180 && h < 650), "category spacing is not content-driven");
    assert.equal(m.reduced, "none", "reduced motion must disable marquee");
    if (width === 390 && process.env.CAPTURE) {
      await phone.screenshot({ path: "/tmp/cine-site-mobile-fixed.png", fullPage: false });
      await phone.locator("#vision").scrollIntoViewIfNeeded();
      await phone.screenshot({ path: "/tmp/cine-site-mobile-vision.png", fullPage: false });
    }
    const toggle = phone.getByRole("button", { name: "Toggle navigation" });
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert(await phone.getByRole("navigation", { name: "Mobile navigation" }).isVisible());
    await phone.getByRole("button", { name: "Close menu" }).click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert(await toggle.evaluate((el) => el === document.activeElement), "close must restore keyboard focus");
    console.log(width, "mobile hero passed", `content=${Math.round(m.inner.w)}px, footer=${Math.round(m.footer.w)}px`);
    await phone.close();
  }

  const motion = await b.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
  });
  await motion.route("**/*", (r) => {
    const path = new URL(r.request().url()).pathname;
    const file = root + path + (path.endsWith("/") ? "index.html" : "");
    return fs.existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404 });
  });
  await motion.goto(home);
  const track = motion.locator(".poster-track").first();
  const state = () => track.evaluate((el) => getComputedStyle(el).animationPlayState);
  assert.equal(await state(), "running", "mobile marquee should animate by default");
  const start = await track.evaluate((el) => getComputedStyle(el).transform);
  await motion.waitForFunction((before) => getComputedStyle(document.querySelector(".poster-track")).transform !== before, start);
  await motion.getByRole("button", { name: "Pause motion" }).click();
  assert.equal(await state(), "paused");
  await motion.reload();
  assert.equal(await state(), "paused", "motion preference persists");
  await motion.getByRole("button", { name: "Play motion" }).click();
  assert.equal(await state(), "running");
  await motion.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await motion.waitForFunction(() => document.querySelector(".cine-hero").classList.contains("is-offscreen"));
  assert.equal(await state(), "paused", "offscreen marquee must pause");
  await motion.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await motion.waitForFunction(() => !document.querySelector(".cine-hero").classList.contains("is-offscreen"));
  assert.equal(await state(), "running", "returning to hero resumes allowed motion");
  await motion.close();
  console.log("mobile motion controls passed");
} finally {
  await b.close();
}

// Run mock-catalog browser coverage in the existing Chromium CI website step.
if (process.env.WEBSITE_BROWSER !== "webkit") await import("./live-release-website.mjs");
