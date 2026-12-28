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
    const beforeCard = await card.boundingBox();
    const beforeImg = await img.boundingBox();
    const scale = () =>
      img.evaluate((el) => {
        const t = getComputedStyle(el).transform;
        if (!t || t === "none") return 1;
        const m = new DOMMatrix(t);
        return m.a;
      });
    const visual = () =>
      card.evaluate((el) => {
        const img = el.querySelector("img");
        const art = el.querySelector(".mv-poster-art") || el.querySelector(".poster-art") || el;
        const as = getComputedStyle(art);
        const is = img ? getComputedStyle(img) : as;
        const r = (img || art).getBoundingClientRect();
        return {
          shadow: as.boxShadow,
          transform: is.transform,
          filter: is.filter,
          opacity: is.opacity,
          w: Math.round(r.width),
          h: Math.round(r.height),
          x: Math.round(r.x),
          y: Math.round(r.y),
        };
      });
    const beforeVisual = await visual();
    await card.hover();
    await p.waitForTimeout(240);
    if (process.env.CAPTURE && !touch)
      await p.screenshot({ path: process.env.CAPTURE });
    if (process.env.BASELINE) continue;
    assert.deepEqual(await neighbor.boundingBox(), before);
    assert.deepEqual(await card.boundingBox(), beforeCard);
    assert.deepEqual(await img.boundingBox(), beforeImg);
    assert.deepEqual(await visual(), beforeVisual);
    assert(Math.abs((await scale()) - 1) < 0.01);
    assert(
      await img.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          b = el.closest(".rail").getBoundingClientRect(),
          card = el.closest(".poster"),
          next = Array.from(card?.querySelectorAll("b, span") ?? []).find(
            (n) => n.getBoundingClientRect().height > 0,
          );
        return (
          r.top > b.top &&
          r.left >= b.left &&
          !!next &&
          r.bottom <= next.getBoundingClientRect().top + 1
        );
      }),
    );
    if (!touch) {
      await p.mouse.move(0, 0);
      await neighbor.focus();
      await p.keyboard.press("Shift+Tab");
      assert(await card.evaluate((el) => el.matches(":focus-visible")));
      const focusOutline = await card.evaluate((el) => {
        const style = getComputedStyle(el);
        const img = el.querySelector("img");
        const art = el.querySelector(".mv-poster-art") || el;
        const artStyle = getComputedStyle(art);
        const imgStyle = img ? getComputedStyle(img) : artStyle;
        return [style.outlineStyle, style.boxShadow, artStyle.outlineStyle, artStyle.boxShadow, imgStyle.outlineStyle].join("|");
      });
      assert(focusOutline.includes("solid") || focusOutline.includes("rgb"));
      await p.emulateMedia({ reducedMotion: "reduce" });
      await card.hover();
      await p.waitForTimeout(120);
      assert(Math.abs((await scale()) - 1) < 0.01);
      assert.deepEqual(await card.boundingBox(), beforeCard);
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
