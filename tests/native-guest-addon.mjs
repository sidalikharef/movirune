import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

const media = {
  id: "tmdb:movie:1", Name: "Moonlight", Date: "2024-03-01", Language: "en", Overview: "A carefully framed story used for source-state validation.", Rating: 8.1, Runtime: 118,
  Poster: "", Backdrop: "", Logo: "", Genres: ["Drama"], Cast: null, Crew: null, Trailers: [], Seasons: [], Episodes: [], Related: [], IMDB: "tt0000001",
};
const manifestUrl = "https://provider.example/manifest.json";
const manifest = {
  id: "org.movirune.reference", version: "1.0.0", name: "Reference Provider", description: "A compatible local-first reference provider used to validate guest installation, configuration, persistence, source discovery and resume playback.", types: ["movie"], idPrefixes: ["tt"],
  resources: ["catalog", "meta", "stream"], catalogs: [{ type: "movie", id: "open", name: "Open Reference", extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }] }],
  config: [
    { key: "display_label", type: "text", title: "Display label", required: true },
    { key: "token", type: "password", title: "Optional token", required: false },
  ],
  behaviorHints: { configurationRequired: false },
};
const catalog = { metas: [
  { id: "tt9000001", type: "movie", name: "Reference Film", description: "Reference test media for resume.", releaseInfo: "2024", year: "2024" },
  { id: "tt9000009", type: "movie", name: "Reference Empty", description: "Title with no sources.", releaseInfo: "2024", year: "2024" },
] };
const meta = { id: "tt9000001", type: "movie", name: "Reference Film", description: "Reference test media for resume.", releaseInfo: "2024", background: "https://media.example/backdrop.svg", videos: [] };
const emptyMeta = { id: "tt9000009", type: "movie", name: "Reference Empty", description: "Title with no sources.", releaseInfo: "2024", background: "https://media.example/backdrop.svg", videos: [] };
const initialGuest = {
  saved: [], favorites: [], collections: [], addons: [], hidden: [],
  progress: { "addon:org.movirune.reference:movie:tt9000001": { name: "Reference Film", position: 42, duration: 120, completed: false } },
  providers: [],
};
const initScript = ({ manifestUrl, manifest, catalog, meta, emptyMeta, initialGuest, media }) => {
  const guestKey = "__native_test_guest_state";
  const secretKey = "__native_test_addon_secrets";
  const commandKey = "__native_test_commands";
  if (!localStorage.getItem(guestKey)) localStorage.setItem(guestKey, JSON.stringify(initialGuest));
  if (!localStorage.getItem(secretKey)) localStorage.setItem(secretKey, JSON.stringify({}));
  localStorage.setItem(commandKey, JSON.stringify([]));
  window.isTauri = true;
  const secrets = () => JSON.parse(localStorage.getItem(secretKey) || "{}");
  const saveSecrets = (value) => localStorage.setItem(secretKey, JSON.stringify(value));
  const commands = () => JSON.parse(localStorage.getItem(commandKey) || "[]");
  const saveCommand = (name, args) => { const list = commands(); list.push({ name, args }); localStorage.setItem(commandKey, JSON.stringify(list)); };
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args = {}) => {
      if (command === "desktop_config_get") return { autostart: false };
      if (command === "desktop_config_set") { saveCommand(command, args); return args.config; }
      if (command === "diagnostics") return { os: "linux", version: "test", revision: "test" };
      if (command === "account_origin") return "https://api.test";
      if (command === "account_environment_command") return "guest";
      if (command === "account_request") {
        if (args.path === "public/discovery" && args.body?.feed === "details") return { Items: [media], More: false };
        if (args.path === "public/discovery") return { Items: [media], More: false };
        if (args.path === "public/person-search") return [];
        if (args.path === "me") throw { status: 401 };
        return { ok: true };
      }
      if (command === "guest_state") {
        if (args.value === null || args.value === undefined) return localStorage.getItem(guestKey);
        localStorage.setItem(guestKey, args.value);
        return null;
      }
      if (command === "addon_fetch") {
        saveCommand(command, args);
        const pathname = (() => { try { return new URL(args.url).pathname; } catch { return args.url; } })();
        if (args.url === manifestUrl) return JSON.stringify(manifest);
        if (pathname.endsWith("/catalog/movie/open.json")) return JSON.stringify(catalog);
        if (pathname.endsWith("/meta/movie/tt9000001.json")) return JSON.stringify(meta);
        if (pathname.endsWith("/meta/movie/tt9000009.json")) return JSON.stringify(emptyMeta);
        if (pathname.endsWith("/stream/movie/tt9000001.json")) return JSON.stringify({ streams: [
          { name: "Reference 1080p HEVC", title: "HTTPS · authorized test video · English audio · English subtitles", url: "https://media.example/video.mp4", audioLanguages: ["English"], subtitleLanguages: ["English"], videoCodec: "HEVC", audioCodec: "AAC", audioChannels: "5.1", videoSize: 953548800 },
          { name: "HLS adaptive sample", title: "HTTPS HLS adaptive stream", url: "https://media.example/video.m3u8" },
          { name: "P2P sample", title: "Peer-to-peer sample", infoHash: "0123456789abcdef0123456789abcdef01234567" },
        ] });
        if (pathname.endsWith("/stream/movie/tt9000009.json")) return JSON.stringify({ streams: [] });
        throw 469;
      }
      if (command === "addon_secret_set") { const current = secrets(); current[args.scope + "|" + args.key] = args.value; saveSecrets(current); return null; }
      if (command === "addon_secret_lookup") { const value = secrets()[args.scope + "|" + args.key]; if (!value) throw 404; return value; }
      if (command === "addon_secret_delete") { const current = secrets(); delete current[args.scope + "|" + args.key]; saveSecrets(current); return null; }
      if (command === "addon_config_get") { const all = JSON.parse(localStorage.getItem("__native_test_addon_config") || "{}"); return JSON.stringify(all[args.account + "|" + args.origin] || {}); }
      if (command === "addon_config_set") { const all = JSON.parse(localStorage.getItem("__native_test_addon_config") || "{}"); all[args.account + "|" + args.origin] = args.values; localStorage.setItem("__native_test_addon_config", JSON.stringify(all)); return null; }
      if (command === "p2p_storage_get") return JSON.parse(localStorage.getItem("__native_test_p2p") || '{"consentGranted":false,"p2pEnabled":false}');
      if (command === "p2p_streaming_set") { const next = { consentGranted: Boolean(args.consentGranted), p2pEnabled: Boolean(args.p2pEnabled) }; localStorage.setItem("__native_test_p2p", JSON.stringify(next)); return next; }
      if (command === "play_stream") { saveCommand(command, args); return true; }
      if (command === "playback") return null;
      if (command === "local_media_list") return [];
      if (command === "local_folders") return [];
      if (command === "local_scan_status") return { running: false, folderId: null, seen: 0, imported: 0, skipped: 0, error: null };
      return null;
    },
  };
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(initScript, { manifestUrl, manifest, catalog, meta, emptyMeta, initialGuest, media });
  await page.route("https://app.test/**", (route) => {
    const url = new URL(route.request().url());
    const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://app.test/");
  await page.getByRole("button", { name: /Continue as guest/ }).click();
  await page.getByRole("button", { name: "View details", exact: true }).waitFor();

  // Startup remains optional; the tray and close-to-hide settings are no longer exposed.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("heading", { name: "Desktop startup", exact: true }).waitFor();
  const startup = page.getByLabel("Launch Movirune at system startup");
  assert.equal(await startup.isChecked(), false);
  await startup.check();
  await page.getByText("Desktop startup preference saved.", { exact: true }).waitFor();
  const desktopConfig = await page.evaluate(() => JSON.parse(localStorage.getItem("__native_test_commands") || "[]").find((entry) => entry.name === "desktop_config_set"));
  assert.deepEqual(desktopConfig.args, { config: { autostart: true } });
  assert.equal(await page.getByText(/system tray|hide to tray|start minimized/i).count(), 0);
  await page.getByText("Closing the window stops playback and quits Movirune.", { exact: true }).waitFor();
  await page.locator(".mv-sidebar nav button", { hasText: "Home" }).click();
  await page.getByRole("button", { name: "View details", exact: true }).waitFor();

  // No enabled playback provider: clean empty state with Manage Add-ons shortcut, not a red error.
  await page.getByRole("button", { name: "View details", exact: true }).click();
  await page.getByRole("heading", { name: "Moonlight", exact: true }).waitFor();
  await page.locator(".mv-detail-hero .mv-actions .mv-btn.primary").click();
  await page.locator(".mv-watch-page").waitFor();
  const noProvider = page.locator(".mv-watch-page .mv-source-empty");
  await noProvider.waitFor();
  assert.match(await noProvider.innerText(), /No playback provider is enabled/i);
  assert.equal(await page.locator(".mv-watch-page .mv-source-status.error").count(), 0, "empty source state is not a critical red error");
  await noProvider.getByRole("button", { name: "Manage Add-ons" }).click();
  await page.getByRole("heading", { name: "Add-ons", exact: true }).waitFor();

  // Guest installation with required config + secret storage.
  await page.locator(".mv-addons-view .mv-page-head .mv-btn.primary").click();
  const dialog = page.locator(".mv-dialog.addon");
  await dialog.waitFor();
  assert.equal(await page.locator(".mv-overlay").evaluate((node) => node.parentElement?.id), "root", "guest dialog uses portal");
  await dialog.getByLabel("Manifest URL").fill(manifestUrl);
  await dialog.getByRole("button", { name: "Review manifest", exact: true }).click();
  await dialog.getByRole("heading", { name: /Reference Provider/ }).waitFor();
  assert.match(await dialog.innerText(), /No playback streams declared|Declares playback sources/, "review shows playback compatibility");
  await dialog.locator('label:has-text("Display label") input').fill("Local Guest");
  const guestCredential = randomBytes(12).toString("hex");
  await dialog.locator('label:has-text("Optional token") input').fill(guestCredential);
  await dialog.getByRole("button", { name: "Install add-on", exact: true }).click();
  await dialog.waitFor({ state: "detached", timeout: 5000 });
  await page.locator(".mv-addons-view .mv-provider-row", { hasText: "Reference Provider" }).waitFor();
  const afterInstall = await page.evaluate(() => ({
    guest: JSON.parse(localStorage.getItem("__native_test_guest_state") || "{}"),
    secrets: JSON.parse(localStorage.getItem("__native_test_addon_secrets") || "{}"),
    commands: JSON.parse(localStorage.getItem("__native_test_commands") || "[]"),
  }));
  assert.equal(afterInstall.guest.addons.length, 1, "guest add-on persisted locally");
  assert.equal(afterInstall.guest.addons[0].origin, manifestUrl);
  assert.equal(afterInstall.guest.addons[0].enabled, false, "guest add-on starts disabled");
  assert.ok(Object.values(afterInstall.secrets).includes(guestCredential), "guest secret stored through native credential command");
  assert.ok(afterInstall.commands.some((entry) => entry.name === "addon_fetch" && entry.args.url === manifestUrl), "guest preview used native fetch");
  assert.ok(await page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.includes("addon") && value.includes("Local Guest"))), "guest config persisted");

  // Enable for this guest device, reload, and verify persistence across application restart.
  const providerRow = page.locator(".mv-addons-view .mv-provider-row", { hasText: "Reference Provider" });
  await providerRow.getByRole("switch").click();
  await page.waitForTimeout(150);
  const enabledState = await page.evaluate(() => JSON.parse(localStorage.getItem("__native_test_guest_state") || "{}").addons[0].enabled);
  assert.equal(enabledState, true, "guest enablement persisted");
  await page.reload();
  await page.getByRole("button", { name: /Continue as guest/ }).click();
  await page.locator(".mv-sidebar nav button", { hasText: "Add-ons" }).click();
  const persistedRow = page.locator(".mv-addons-view .mv-provider-row", { hasText: "Reference Provider" });
  await persistedRow.waitFor();
  assert.equal(await persistedRow.getByRole("switch").getAttribute("aria-checked"), "true", "guest add-on survives reload enabled");
  await persistedRow.locator(".mv-provider-menu summary").click();
  await persistedRow.locator(".mv-provider-menu-list button", { hasText: "Configure" }).click();
  await page.locator(".mv-dialog input[type=text]").waitFor();
  assert.equal(await page.locator(".mv-dialog input[type=text]").inputValue(), "Local Guest", "guest config survives reload");
  await page.locator(".mv-dialog").getByRole("button", { name: "Cancel", exact: true }).click();

  // Home shelf -> Addon details -> grouped sources + supported/unsupported indicators + resume playback.
  await page.locator(".mv-sidebar nav button", { hasText: "Home" }).click();
  const shelf = page.locator(".mv-addon-shelf");
  await shelf.scrollIntoViewIfNeeded();
  await shelf.getByText("Reference Film", { exact: true }).waitFor();
  await shelf.locator(".mv-poster").filter({ hasText: "Reference Film" }).locator(".mv-poster-open").click();
  await page.getByRole("heading", { name: "Reference Film", exact: true }).waitFor();
  await page.locator(".mv-detail-hero .mv-actions .mv-btn.primary").click();
  const watch = page.locator(".mv-watch-page");
  await watch.waitFor();
  assert.equal(await watch.locator(".mv-watch-art").count(), 1, "Watch now uses one full-window artwork layer");
  await watch.locator(".mv-watch-source").first().waitFor();
  await watch.getByText("HTTPS progressive · playable").waitFor();
  await watch.getByText("HLS adaptive · playable").waitFor();
  const gatedP2p = watch.locator(".mv-watch-source.is-unsupported");
  await gatedP2p.waitFor();
  assert.match(await gatedP2p.innerText(), /Enable P2P/);
  assert.match(await gatedP2p.innerText(), /BitTorrent P2P · opt-in/);
  assert.equal(await watch.locator(".mv-watch-p2p input[type=checkbox]").count(), 0, "no repetitive per-session P2P checkbox");
  assert.equal(await watch.getByRole("dialog").count(), 0, "P2P preference is not a modal");
  await watch.getByRole("button", { name: "Enable P2P playback", exact: true }).waitFor();
  await gatedP2p.click();
  await watch.locator("button.mv-watch-source").filter({ hasText: "P2P sample" }).waitFor();
  assert.equal(await watch.locator(".mv-watch-source.is-unsupported").count(), 0, "P2P becomes playable after consent");
  assert.equal((await watch.locator(".mv-watch-source-title b").first().innerText()).toLowerCase(), "reference provider", "sources grouped under provider");
  assert.match(await watch.innerText(), /1080p.*HEVC.*5\.1/s, "provider-reported technical metadata is shown");
  assert.match(await watch.innerText(), /Audio:.*English.*Subtitles:.*English/is, "audio and subtitle languages are separated");
  assert.match(await watch.innerText(), /Resume from\s+0:42/i, "saved resume timestamp is shown");
  await watch.locator(".mv-watch-resume input[type=checkbox]").check();
  assert.ok(await watch.locator(".mv-watch-resume input[type=checkbox]").isChecked(), "start from beginning option is available");
  await watch.locator(".mv-watch-resume input[type=checkbox]").uncheck();
  await watch.locator("button.mv-watch-source:not(.is-unsupported)").first().click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("__native_test_commands") || "[]").some((entry) => entry.name === "play_stream"));
  const played = await page.evaluate(() => JSON.parse(localStorage.getItem("__native_test_commands") || "[]").filter((entry) => entry.name === "play_stream").pop());
  assert.equal(played.args.url, "https://media.example/video.mp4", "supported source passed to native player");
  assert.equal(played.args.start, 42, "saved guest progress resumes playback");
  assert.equal(errors.length, 0, "no page errors during guest add-on flow: " + errors.join("; "));
  await page.close();

  // Empty source result for a specific title: helpful empty state and Retry, not an application error.
  const emptyPage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const emptyErrors = [];
  emptyPage.on("pageerror", (e) => emptyErrors.push(e.message));
  await emptyPage.addInitScript(initScript, { manifestUrl, manifest, catalog, meta, emptyMeta, initialGuest, media });
  // Seed an enabled guest provider directly to focus on the empty source result.
  await emptyPage.addInitScript(() => {
    const state = JSON.parse(localStorage.getItem("__native_test_guest_state") || "{}");
    state.addons = [{ origin: "https://provider.example/manifest.json", manifest: { id: "org.movirune.reference", name: "Reference Provider", version: "1.0.0", description: "Reference", types: ["movie"], resources: ["catalog", "meta", "stream"], catalogs: [{ type: "movie", id: "open", name: "Open Reference" }], configSchema: [], needsConfig: false, manifestVersion: 1 }, enabled: true }];
    localStorage.setItem("__native_test_guest_state", JSON.stringify(state));
  });
  await emptyPage.route("https://app.test/**", (route) => {
    const url = new URL(route.request().url());
    const path = "apps/desktop/dist" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
  });
  await emptyPage.goto("https://app.test/");
  await emptyPage.getByRole("button", { name: /Continue as guest/ }).click();
  await emptyPage.locator(".mv-addon-shelf").scrollIntoViewIfNeeded();
  await emptyPage.locator(".mv-addon-shelf .mv-poster").filter({ hasText: "Reference Empty" }).locator(".mv-poster-open").click();
  await emptyPage.getByRole("heading", { name: "Reference Empty", exact: true }).waitFor();
  await emptyPage.getByRole("button", { name: "Watch now", exact: true }).first().click();
  const emptyWatch = emptyPage.locator(".mv-watch-page");
  await emptyWatch.locator(".mv-source-empty").waitFor();
  const emptyBox = emptyWatch.locator(".mv-source-empty");
  assert.match(await emptyBox.innerText(), /No sources available for this title/i);
  assert.equal(await emptyWatch.locator(".mv-source-status.error").count(), 0, "empty source result is not a critical red error");
  assert.equal(await emptyBox.getByRole("button", { name: "Refresh sources" }).count(), 1, "empty source state offers refresh");
  assert.equal(emptyErrors.length, 0, "no page errors during empty source flow: " + emptyErrors.join("; "));
  await emptyPage.close();
  console.log("Native guest add-on installation, config, persistence, restart, source-state and resume assertions passed");
} finally {
  await browser.close();
}
