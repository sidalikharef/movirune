import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

const originPath = "provider/" + "a".repeat(90) + "/" + "segment-".repeat(8) + "manifest.json";
const manifestUrl = "https://provider.example/" + originPath;
const longDescription = "This compatible reference provider exposes catalogues, metadata and direct HTTPS progressive playback for authorized test media. " + "UninterruptedDescription".repeat(34);
const reviewedManifest = {
  id: "org.example.review", name: "Compatible Reference Provider", version: "2.4.1", manifestVersion: 2,
  description: longDescription, author: "Reference Author",
  types: ["movie", "series"], resources: ["catalog", "meta", "stream", "subtitles", "optional_preview"],
  unsupportedResources: ["optional_preview"], resourceSpecs: [{ name: "stream", types: ["movie", "series"], idPrefixes: ["tt"] }],
  idPrefixes: ["tt"], catalogs: [{ id: "open", type: "movie", name: "Open" }], addonCatalogs: [],
  permissions: ["metadata.read", "catalog.read", "stream.read"],
  platforms: ["linux"], needsConfig: true,
  configSchema: [
    { key: "region", label: "Region", type: "select", required: true, options: ["eu", "us"] },
    { key: "display_label", label: "Display label", type: "text", required: false, description: "Shown in local diagnostics only." },
    { key: "notes", label: "Notes", type: "text", required: false, description: "A long uninterrupted optional value: " + "n".repeat(260) },
    { key: "endpoint", label: "Optional endpoint", type: "url", required: false, description: "HTTPS only." },
    { key: "mode", label: "Mode", type: "select", required: false, options: ["standard", "extended"] },
  ],
};
const profile = { id: "p1", name: "Alex", avatar: "orbit", max_age: 21, locked: false, system_kind: "" };
const origin = "https://api.test";

async function mockApi(page) {
  let installed = false;
  let installAttempts = 0;
  const bodies = [];
  const community = async (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    if (body.action === "list") {
      return route.fulfill({ json: installed ? [{ origin: manifestUrl, manifest: reviewedManifest, checked: "2026-12-19T12:00:00Z", enabled: true }] : [] });
    }
    if (body.action === "preview") return route.fulfill({ json: reviewedManifest });
    if (body.action === "install") {
      installAttempts += 1;
      if (installAttempts <= 2) return route.fulfill({ status: 502, json: { error: "manifest_unreachable", requestId: "req-install" } });
      await new Promise((resolve) => setTimeout(resolve, 450));
      installed = true;
      return route.fulfill({ json: reviewedManifest });
    }
    return route.fulfill({ json: { ok: true } });
  };
  await page.route("https://api.test/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE" } });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === "/v1/login" && method === "POST") return route.fulfill({ json: { access: "a", refresh: "r" } });
    if (path === "/v1/me") return route.fulfill({ json: { account: "a1", session: "s1", verified: true, email: "owner@example.org" } });
    if (path === "/v1/profiles" && method === "GET") return route.fulfill({ json: [profile] });
    if (path.endsWith("/sync")) return route.fulfill({ json: { entries: [], more: false, cursor: 0 } });
    if (path.endsWith("/providers") && method === "GET") return route.fulfill({ json: { categories: [], providers: [{ id: "tmdb", name: "TMDB discovery", kind: "metadata", category: "movies", description: "Built-in discovery", version: 1, builtin: true, enabled: true, installed: true, removed: false, source: "builtin" }] } });
    if (path.endsWith("/community") && method === "POST") return community(route);
    if (path.endsWith("/discovery") && method === "POST") return route.fulfill({ json: { Items: [], More: false } });
    if (path === "/v1/public/discovery") return route.fulfill({ json: { Items: [], More: false } });
    if (path.startsWith("/v1/public/person/")) return route.fulfill({ json: { id: "tmdb:person:1", name: "Person", profile: "", birthday: "", placeOfBirth: "", knownForDepartment: "", biography: "", credits: [] } });
    return route.fulfill({ json: { ok: true } });
  });
  return { bodies, installAttempts: () => installAttempts };
}

const browser = await chromium.launch();
try {
  for (const [width, height] of [[800, 600], [1920, 1080], [2560, 1440], [3440, 1440]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("https://app.test/**", (route) => {
      const url = new URL(route.request().url());
      const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
      return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
    });
    const api = await mockApi(page);
    await page.goto("https://app.test/");
    await page.locator('input[autocomplete="username"]').fill("owner@example.org");
    await page.locator('input[autocomplete="current-password"]').fill("fixture-login-value");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Who's watching?" }).waitFor();

    // Standard shared dialog through the portal: full viewport, centered, fixed footer, Escape and focus return.
    const addProfile = page.locator(".mv-profile-card.add");
    await addProfile.click();
    await page.locator(".mv-dialog.standard").waitFor();
    await page.waitForTimeout(50);
    const standard = await page.evaluate(() => {
      const overlay = document.querySelector(".mv-overlay");
      const dialog = document.querySelector(".mv-dialog");
      const footer = document.querySelector(".mv-dialog-footer");
      const body = document.querySelector(".mv-dialog-body");
      const o = overlay.getBoundingClientRect(), d = dialog.getBoundingClientRect(), f = footer.getBoundingClientRect();
      return {
        parent: overlay.parentElement?.id ?? "", overlay: { x: o.x, y: o.y, width: o.width, height: o.height },
        centerX: Math.abs(d.left + d.width / 2 - innerWidth / 2), centerY: Math.abs(d.top + d.height / 2 - innerHeight / 2),
        footerVisible: f.top >= 0 && f.bottom <= innerHeight + 0.5, footerInDialog: f.top >= d.top - 0.5 && f.bottom <= d.bottom + 0.5,
        horizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 1 || body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    assert.equal(standard.parent, "root", "dialog portal attaches to application root");
    assert.deepEqual(standard.overlay, { x: 0, y: 0, width, height }, "overlay covers full application viewport");
    assert.ok(standard.centerX <= 1 && standard.centerY <= 1, "standard dialog is centered");
    assert.ok(standard.footerVisible && standard.footerInDialog && !standard.horizontalOverflow, "standard dialog footer and overflow");
    await page.keyboard.press("Escape");
    await page.locator(".mv-dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(50);
    const restored = await page.evaluate(() => ({ tag: document.activeElement?.tagName, cls: document.activeElement?.className ?? "" }));
    assert.equal(restored.tag, "BUTTON", "focus returns to the opener after closing a dialog");
    assert.equal(errors.length, 0, "no page errors before sign-in flow");

    await page.getByRole("button", { name: /Alex/ }).click();
    await page.locator(".mv-sidebar nav button", { hasText: "Add-ons" }).click();
    await page.getByRole("heading", { name: "Add-ons", exact: true }).waitFor();
    const mainScrollBefore = await page.locator("#movirune-main").evaluate((node) => { node.scrollTop = 65; return node.scrollTop; });
    const openButton = page.locator(".mv-addons-view .mv-page-head .mv-btn.primary");
    await openButton.click();
    const dialog = page.locator(".mv-dialog.addon");
    await dialog.waitFor();
    await page.waitForTimeout(50);
    const locked = await page.evaluate(() => ({
      bodyInline: document.body.style.overflow,
      rootInline: document.documentElement.style.overflow,
      mainInline: document.getElementById("movirune-main").style.overflow,
      mainComputed: getComputedStyle(document.getElementById("movirune-main")).overflow,
      mainScroll: document.getElementById("movirune-main").scrollTop,
    }));
    assert.equal(locked.bodyInline, "hidden", "background body scroll locked");
    assert.equal(locked.rootInline, "hidden", "background root scroll locked");
    assert.equal(locked.mainInline, "hidden", "background main scroll container locked");
    assert.ok(locked.mainComputed === "hidden" || locked.mainComputed === "hidden auto", "main scroll container computed overflow is locked");
    assert.ok(Math.abs(locked.mainScroll - mainScrollBefore) <= 1, "opening modal does not move underlying scroll");

    const urlInput = dialog.getByLabel("Manifest URL");
    assert.ok((await urlInput.getAttribute("type")) === "url");
    const stageFooter = await dialog.evaluate((node) => {
      const footer = node.querySelector(".mv-dialog-footer");
      const buttons = [...footer.querySelectorAll("button")];
      const cancel = buttons.find((b) => b.textContent?.includes("Cancel"));
      const review = buttons.find((b) => b.textContent?.includes("Review manifest"));
      const d = node.getBoundingClientRect(), f = footer.getBoundingClientRect();
      return { heights: buttons.map((b) => b.getBoundingClientRect().height), cancelRight: cancel.getBoundingClientRect().right, reviewLeft: review.getBoundingClientRect().left, footerInside: f.bottom <= d.bottom + 0.5 && f.top >= d.top - 0.5 };
    });
    assert.ok(stageFooter.heights.every((value) => Math.abs(value - 44) <= 0.5), "input footer actions are 44px high");
    assert.ok(stageFooter.cancelRight <= stageFooter.reviewLeft + 0.5 && stageFooter.footerInside, "input footer right-aligned actions stay inside dialog");
    await urlInput.fill(manifestUrl);
    await dialog.getByRole("button", { name: "Review manifest", exact: true }).click();
    await dialog.getByRole("heading", { name: /Compatible Reference Provider/ }).waitFor();

    const review = await page.evaluate(() => {
      const overlay = document.querySelector(".mv-overlay");
      const dialog = document.querySelector(".mv-dialog");
      const body = document.querySelector(".mv-dialog-body");
      const header = dialog.querySelector("header");
      const footer = dialog.querySelector(".mv-dialog-footer");
      const desc = dialog.querySelector(".mv-addon-description p");
      const o = overlay.getBoundingClientRect(), d = dialog.getBoundingClientRect(), h = header.getBoundingClientRect(), f = footer.getBoundingClientRect();
      const buttons = [...footer.querySelectorAll("button")];
      const back = buttons.find((b) => b.textContent?.includes("Back"));
      const cancel = buttons.find((b) => b.textContent?.includes("Cancel"));
      const install = buttons.find((b) => b.textContent?.includes("Install add-on"));
      const style = getComputedStyle(desc);
      const origin = dialog.querySelector(".mv-wrap-url");
      return {
        parent: overlay.parentElement?.id ?? "", overlay: { x: o.x, y: o.y, width: o.width, height: o.height },
        overlayZ: Number(getComputedStyle(overlay).zIndex), sidebarZ: Number(getComputedStyle(document.querySelector(".mv-sidebar")).zIndex),
        dialog: { x: d.x, y: d.y, width: d.width, height: d.height },
        centerX: Math.abs(d.left + d.width / 2 - innerWidth / 2), centerY: Math.abs(d.top + d.height / 2 - innerHeight / 2),
        header: { top: h.top, bottom: h.bottom }, footer: { top: f.top, bottom: f.bottom },
        heights: buttons.map((b) => b.getBoundingClientRect().height),
        backLeft: back.getBoundingClientRect().left, cancelLeft: cancel.getBoundingClientRect().left, installRight: install.getBoundingClientRect().right,
        cancelRight: cancel.getBoundingClientRect().right, installLeft: install.getBoundingClientRect().left,
        horizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 1 || body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        descLines: Math.round(desc.getBoundingClientRect().height / parseFloat(style.lineHeight)),
        descClamped: desc.classList.contains("clamped"), descHeight: desc.getBoundingClientRect().height,
        originWords: origin ? getComputedStyle(origin).overflowWrap : "",
        bodyOverflowY: getComputedStyle(body).overflowY,
        bodyScrollable: body.scrollHeight > body.clientHeight,
        bodyMaxHeight: getComputedStyle(dialog).maxHeight,
        footerBottomVisible: f.bottom <= innerHeight + 0.5 && f.top >= 0,
      };
    });
    assert.equal(review.parent, "root", "add-on dialog uses root portal");
    assert.deepEqual(review.overlay, { x: 0, y: 0, width, height }, "review overlay covers full viewport including sidebar");
    assert.ok(review.overlayZ >= review.sidebarZ, "overlay stacks above sidebar");
    assert.ok(review.centerX <= 1 && review.centerY <= 1, "review dialog is centered at " + width + "x" + height);
    assert.ok(review.dialog.width >= 600 && review.dialog.width <= 640, "review dialog width is 600-640px: " + review.dialog.width);
    assert.ok(review.dialog.height <= height * 0.85 + 1 && review.dialog.height <= height - 48 + 1, "review dialog max height respects 85vh/viewport minus 48");
    assert.ok(review.footerBottomVisible && review.footer.top >= review.header.bottom, "review header and footer visible");
    assert.ok(review.heights.every((value) => Math.abs(value - 44) <= 0.5), "review footer buttons are 44px high");
    assert.ok(review.backLeft < review.cancelLeft && review.cancelRight <= review.installLeft + 0.5 && review.installRight <= width, "review footer orders Back then Cancel then Install");
    assert.ok(!review.horizontalOverflow, "review dialog has zero horizontal overflow at " + width);
    assert.ok(review.descClamped && review.descLines <= 4, "long description is clamped to ~4 lines");
    assert.ok(review.originWords.includes("anywhere") || review.originWords.includes("break-word"), "origin wraps long URLs");
    assert.equal(review.bodyOverflowY, "auto", "dialog body scrolls independently");
    assert.ok(review.bodyScrollable, "long review content overflows within scrollable body");
    await dialog.getByRole("button", { name: "Read more", exact: true }).click();
    const expandedHeight = await dialog.locator(".mv-addon-description p").evaluate((node) => { const r = node.getBoundingClientRect(); return r.height; });
    assert.ok(expandedHeight > review.descHeight, "Read more expands the description");
    await dialog.getByRole("button", { name: "Read less", exact: true }).click();
    assert.ok(await dialog.locator(".mv-addon-description p.clamped").count() === 1, "Read less re-clamps the description");
    await dialog.locator(".mv-dialog-body").evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await page.waitForTimeout(60);
    const scrolled = await dialog.evaluate((node) => {
      const body = node.querySelector(".mv-dialog-body");
      const h = node.querySelector("header").getBoundingClientRect();
      const f = node.querySelector(".mv-dialog-footer").getBoundingClientRect();
      return { scrollTop: body.scrollTop, headerTop: h.top, footerBottom: f.bottom, visible: h.top >= 0 && f.bottom <= innerHeight + 0.5, install: f.bottom <= innerHeight + 0.5 };
    });
    assert.ok(scrolled.scrollTop > 0 && scrolled.visible && scrolled.install, "header and footer stay visible while body scrolls");
    assert.ok(await dialog.getByRole("button", { name: "Read more", exact: true }).count() <= 1);

    // Install failure: concise in-dialog error, URL/review/config preserved, no page-level duplicate, Retry succeeds.
    await dialog.locator(".mv-dialog-body").evaluate((node) => { node.scrollTop = 0; });
    await dialog.getByLabel("Region").selectOption("eu");
    await dialog.getByRole("button", { name: "Install add-on", exact: true }).click();
    const errorPanel = dialog.locator(".mv-source-status.error");
    await errorPanel.waitFor();
    assert.match(await errorPanel.innerText(), /provider manifest could not be reached/i, "installation error is actionable and provider-specific");
    assert.equal(await page.locator(".mv-addons-view > .mv-inline-error").count(), 0, "installation error is not duplicated behind the modal");
    assert.equal(await dialog.getByRole("heading", { name: /Compatible Reference Provider/ }).count(), 1, "reviewed manifest remains shown after failure");
    assert.equal(await dialog.getByLabel("Region").inputValue(), "eu", "configuration remains after failure");
    const failedBody = api.bodies.find((body) => body.action === "install");
    assert.equal(failedBody.manifest.id, reviewedManifest.id, "authenticated install request carries the reviewed manifest");
    assert.equal(failedBody.url, manifestUrl, "authenticated install request preserves the provider URL");
    await errorPanel.getByRole("button", { name: "Retry", exact: true }).click();
    while (api.installAttempts() < 2) await page.waitForTimeout(20);
    await page.waitForTimeout(60);
    assert.equal(await dialog.locator(".mv-source-status.error").count(), 1, "Retry remains available after a second failure");
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(await dialog.getByLabel("Manifest URL").inputValue(), manifestUrl, "Back preserves the entered URL after failure");
    assert.equal(await dialog.locator(".mv-source-status.error").count(), 0, "Back clears the previous installation error");
    await dialog.getByRole("button", { name: "Review manifest", exact: true }).click();
    await dialog.getByRole("heading", { name: /Compatible Reference Provider/ }).waitFor();
    assert.equal(await dialog.getByLabel("Region").inputValue(), "eu", "reviewed config persists after retry from URL step");
    assert.equal(await dialog.locator(".mv-source-status.error").count(), 0, "reviewing another manifest clears old errors");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await openButton.click();
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel("Manifest URL").inputValue(), "", "reopening resets the URL");
    assert.equal(await dialog.locator(".mv-source-status.error").count(), 0, "reopening resets modal errors");
    await dialog.getByLabel("Manifest URL").fill(manifestUrl);
    await dialog.getByRole("button", { name: "Review manifest", exact: true }).click();
    await dialog.getByRole("heading", { name: /Compatible Reference Provider/ }).waitFor();
    assert.equal(await dialog.getByLabel("Region").inputValue(), "eu", "saved configuration restores on next review");
    await dialog.getByRole("button", { name: "Install add-on", exact: true }).click();
    await dialog.getByRole("button", { name: /Installing/ }).waitFor();
    assert.ok(await dialog.getByRole("button", { name: /Installing/ }).isDisabled(), "install button is disabled while submitting");
    await dialog.waitFor({ state: "detached", timeout: 5000 });
    await page.getByText("Compatible Reference Provider", { exact: true }).first().waitFor();
    assert.equal(await page.locator(".mv-addons-view .mv-provider-row").filter({ hasText: "Compatible Reference Provider" }).count(), 1, "installed list refreshes immediately");
    assert.equal(api.bodies.filter((body) => body.action === "install").length, 3, "duplicate submission was not sent");
    assert.ok(api.bodies.filter((body) => body.action === "list").length >= 2, "installed list refetched after successful install");
    const configSaved = await page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.includes("addon") && value.includes('"region":"eu"')));
    assert.ok(configSaved, "provider configuration was persisted");
    const toastVisible = await page.locator(".mv-toast").innerText();
    assert.match(toastVisible, /Add-on installed/i);
    await page.waitForTimeout(3200);
    assert.equal(await page.locator(".mv-toast").count(), 0, "success toast clears within three seconds");
    const restoredAfterInstall = await page.evaluate(() => ({
      bodyOverflow: document.body.style.overflow,
      rootOverflow: document.documentElement.style.overflow,
      mainOverflow: document.getElementById("movirune-main").style.overflow,
    }));
    assert.deepEqual(restoredAfterInstall, { bodyOverflow: "", rootOverflow: "", mainOverflow: "" }, "background scroll styles restored after success");
    assert.equal(errors.length, 0, "no page errors during add-on flow: " + errors.join("; "));
    await page.close();
  }
  console.log("Add-on dialog, viewport, overflow, review, authenticated install error-recovery and success assertions passed");
} finally {
  await browser.close();
}
