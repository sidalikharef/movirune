import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  for (const touch of [false, true]) {
    const p = await browser.newPage({
      viewport: { width: 1280, height: 850 },
      hasTouch: touch,
    });
    await p.route("https://demo.test/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        path: "apps/desktop/dist-fixture" + (path === "/" ? "/fixture.html" : path),
      });
    });
    await p.goto("https://demo.test/");
    const card = p.locator(".poster").first(),
      img = card.locator("img");
    await img.evaluate((el) => el.decode());
    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const neighbor = p.locator(".poster").nth(1);
    const before = await neighbor.boundingBox();
    await card.hover();
    await p.waitForTimeout(240);
    const scale = () =>
      img.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    if (process.env.CAPTURE && !touch)
      await p.screenshot({ path: process.env.CAPTURE });
    if (process.env.BASELINE) continue;
    assert.equal(
      await card.evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgba(0, 0, 0, 0)",
    );
    assert.deepEqual(await neighbor.boundingBox(), before);
    if (touch) assert.equal(await scale(), 1);
    else {
      assert(Math.abs((await scale()) - 1.03) < 0.001);
      assert(
        await img.evaluate((el) => {
          const r = el.getBoundingClientRect(),
            b = el.closest(".rail").getBoundingClientRect();
          return (
            r.top > b.top &&
            r.left >= b.left &&
            r.bottom < el.nextElementSibling.getBoundingClientRect().top
          );
        }),
      );
      await p.mouse.move(0, 0);
      await neighbor.focus();
      await p.keyboard.press("Shift+Tab");
      assert(
        await card.evaluate(
          (el) =>
            el.matches(":focus-visible") &&
            getComputedStyle(el.querySelector("img")).outlineStyle === "solid",
        ),
      );
      await p.emulateMedia({ reducedMotion: "reduce" });
      await card.hover();
      assert.equal(await scale(), 1);
    }
    for (const width of [1920, 810, 390, 320]) {
      await p.setViewportSize({ width, height: 800 });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await p.close();
  }
  console.log("Poster interaction checks passed");
} finally {
  await browser.close();
}
