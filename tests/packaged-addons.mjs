import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const driver = process.env.WEBDRIVER_URL || "http://127.0.0.1:4455";
const app = process.env.MOVIRUNE_APP_BINARY || "target/release/movirune-desktop";
const provider = process.env.PROVIDER_MANIFEST_URL;
const mode = process.env.PACKAGED_E2E_MODE || "guest";
const apiOrigin = process.env.MOVIRUNE_E2E_API_ORIGIN || "";
if (!provider) throw new Error("PROVIDER_MANIFEST_URL is required");
let session;

async function wd(method, path, body) {
  const response = await fetch(driver + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  if (payload.value && payload.value.error) throw Object.assign(new Error(payload.value.message || payload.value.error), { wd: payload.value });
  if (!response.ok) throw new Error("WebDriver HTTP " + response.status);
  return payload.value;
}
async function closeSession() {
  if (!session) return;
  try { await wd("DELETE", "/session/" + session); } catch { /* already closed */ }
  session = undefined;
}
async function openSession() {
  await closeSession();
  const value = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "wry", "tauri:options": { application: app } } } });
  session = value.sessionId;
}
async function js(script, args = []) {
  return wd("POST", "/session/" + session + "/execute/sync", { script, args });
}
async function waitFor(script, args = [], timeout = 20000, label = "condition") {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await js(script, args);
      if (value) return value;
    } catch (error) { last = error; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  let pageText = "";
  try { pageText = await js("return document.body.innerText.slice(-1400)"); } catch { /* page unavailable */ }
  throw new Error("Timed out waiting for " + label + (last ? ": " + last.message : "") + "\nPAGE: " + pageText);
}
const bodyText = () => js("return document.body.innerText");
const waitText = (text, timeout = 20000) => waitFor("return document.body.innerText.includes(arguments[0])", [text], timeout, "text: " + text);
async function clickButton(text, root = "document") {
  await waitFor(`const root = ${root}; const match = [...root.querySelectorAll("button")].find((button) => button.getClientRects().length && button.textContent.trim().includes(arguments[0])); if (!match) return false; match.click(); return true;`, [text], 20000, "button: " + text);
}
async function fill(css, value) {
  const ok = await waitFor(`const node = document.querySelector(arguments[0]); if (!node) return false; const proto = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : node.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(node, arguments[1]); node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true })); return true;`, [css, value], 15000, "field: " + css);
  assert.ok(ok);
}
async function settleAnimations() {
  try { await js("document.getAnimations?.().forEach((animation) => { try { animation.finish(); } catch {} }); return true;"); } catch { /* no animation API */ }
}
async function modalGeometry(selector = ".mv-dialog") {
  return js(`const dialog = document.querySelector(arguments[0]); const overlay = dialog?.closest(".mv-overlay"); if (!dialog || !overlay) return null; const body = dialog.querySelector(".mv-dialog-body"); const header = dialog.querySelector("header"); const footer = dialog.querySelector("footer"); const o = overlay.getBoundingClientRect(), d = dialog.getBoundingClientRect(); const f = footer?.getBoundingClientRect(); const h = header?.getBoundingClientRect(); const buttons = footer ? [...footer.querySelectorAll("button")] : []; return { parent: overlay.parentElement?.id ?? "", viewport: { width: innerWidth, height: innerHeight }, overlay: { x: o.x, y: o.y, width: o.width, height: o.height }, centerX: Math.abs(d.left + d.width / 2 - innerWidth / 2), centerY: Math.abs(d.top + d.height / 2 - innerHeight / 2), dialog: { width: d.width, height: d.height }, headerVisible: h ? h.top >= -0.5 && h.bottom <= innerHeight + 0.5 : false, footerVisible: f ? f.top >= -0.5 && f.bottom <= innerHeight + 0.5 && f.top >= d.top - 0.5 && f.bottom <= d.bottom + 0.5 : false, footerHeights: buttons.map((b) => b.getBoundingClientRect().height), overflow: dialog.scrollWidth > dialog.clientWidth + 1 || (body && body.scrollWidth > body.clientWidth + 1) || document.documentElement.scrollWidth > innerWidth + 1, labels: buttons.map((b) => b.textContent.trim()) };`, [selector]);
}
async function nativeInvoke(command, args = {}) {
  return js("return window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])", [command, args]);
}
async function playbackStatus() {
  try { return await nativeInvoke("playback", { action: "status" }); } catch { return null; }
}
async function waitPlaying(minimum = 0.5, timeout = 40000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const status = await playbackStatus();
    if (status && typeof status.position === "number" && status.duration > 0 && status.position >= minimum) return status;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for native playback");
}
async function waitStopped(timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (!(await playbackStatus())) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Timed out waiting for native player to stop");
}

async function api(path, { method = "GET", token, body } = {}) {
  const response = await fetch(apiOrigin + path, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let value;
  try { value = text ? JSON.parse(text) : null; } catch { value = text; }
  if (!response.ok) throw new Error("API " + method + " " + path + " -> " + response.status + " " + text);
  return value;
}
async function loginInApp(email, password) {
  await waitFor("return !!document.querySelector('input[autocomplete=username]')", [], 25000, "login form");
  await fill("input[autocomplete=username]", email);
  await fill("input[autocomplete=current-password]", password);
  await clickButton("Sign in", "document.querySelector('form')");
  await waitFor("return document.body.innerText.includes(\"Who's watching?\")", [], 30000, "profile chooser");
}
async function selectProfileInApp(name) {
  await waitFor("return !![...document.querySelectorAll('button.mv-profile-card')].find((button) => button.textContent.includes(arguments[0]))", [name], 20000, "profile card " + name);
  await js("const button = [...document.querySelectorAll('button.mv-profile-card')].find((button) => button.textContent.includes(arguments[0])); button.click(); return true;", [name]);
  await waitFor("return !!document.querySelector('.mv-sidebar nav button')", [], 30000, "main app after profile selection");
}
async function openAddonsInApp() {
  await waitFor("return !![...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons'))", [], 20000, "Add-ons navigation");
  await js("const b = [...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons')); b.click(); return true;");
  await waitFor("return document.querySelector('.mv-addons-view h1')?.textContent === 'Add-ons'", [], 15000, "Add-ons page");
}
function referenceRowScript(action) {
  return `const row = [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].find((row) => row.textContent.includes('Movirune Reference Provider')); if (!row) return null; return (${action})(row);`;
}
async function addonRowState() {
  return js(referenceRowScript("(row) => ({ enabled: row.querySelector('[role=switch]')?.getAttribute('aria-checked'), text: row.textContent })"));
}
async function apiAddonState(token, profileId) {
  const entries = await api("/v1/profiles/" + profileId + "/community", { method: "POST", token, body: { action: "list" } });
  return entries.find((entry) => entry.manifest?.id === "org.movirune.reference") ?? null;
}
async function accountFlow() {
  if (!apiOrigin) throw new Error("MOVIRUNE_E2E_API_ORIGIN is required for account mode");
  const nonce = Date.now();
  const loginValue = randomBytes(18).toString("hex") + "Aa1!";
  const credentials = { email: "packaged-" + nonce + "@example.org", password: loginValue, name: "Packaged Viewer", acceptTerms: true };
  const auth = await api("/v1/register", { method: "POST", body: { ...credentials, device: "Packaged E2E" } });
  const token = auth.access;
  const profileA = (await api("/v1/profiles", { method: "POST", token, body: { name: "Packaged A", avatar: "orbit", maxAge: 21 } })).id;
  const profileB = (await api("/v1/profiles", { method: "POST", token, body: { name: "Packaged B", avatar: "aurora", maxAge: 21 } })).id;

  await openSession();
  await waitText("Sign in to continue");
  await loginInApp(credentials.email, credentials.password);
  await selectProfileInApp("Packaged A");
  await openAddonsInApp();
  await clickButton("Install add-on");
  await waitFor("return !!document.querySelector('.mv-dialog.addon')", [], 15000, "account install dialog");
  await fill(".mv-dialog input[type=url]", provider);
  await clickButton("Review manifest", "document.querySelector('.mv-dialog')");
  await waitFor("return document.querySelector('.mv-dialog h3')?.textContent.includes('Movirune Reference Provider')", [], 30000, "account manifest review");
  await fill(".mv-dialog input[type=text]", "Account Packaged");
  await fill(".mv-dialog input[type=password]", randomBytes(12).toString("hex"));
  await clickButton("Install add-on", "document.querySelector('.mv-dialog')");
  await waitFor("return !document.querySelector('.mv-dialog')", [], 30000, "account install completion");
  await waitFor(referenceRowScript("(row) => !!row"), [], 20000, "account installed row");
  let aState = await apiAddonState(token, profileA);
  let bState = await apiAddonState(token, profileB);
  assert.ok(aState && bState, "installed add-on persisted for the account and is visible from another profile");
  assert.equal(aState.enabled, false, "new account add-on starts disabled on profile A");
  assert.equal(bState.enabled, false, "new account add-on starts disabled on profile B");
  assert.equal(aState.origin, provider, "persisted origin matches reviewed manifest URL");

  // Independent per-profile enablement.
  await js(referenceRowScript("(row) => { row.querySelector('[role=switch]').click(); return true; }"));
  await waitFor(referenceRowScript("(row) => row.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true'"), [], 15000, "profile A enablement");
  aState = await apiAddonState(token, profileA);
  bState = await apiAddonState(token, profileB);
  assert.equal(aState.enabled, true, "profile A enablement persisted");
  assert.equal(bState.enabled, false, "profile B remains independently disabled");
  await js("document.querySelector('.mv-avatar-menu').click(); return true;");
  await waitFor("return document.body.innerText.includes(\"Who's watching?\")", [], 15000, "profile chooser for switching");
  await selectProfileInApp("Packaged B");
  await openAddonsInApp();
  await waitFor(referenceRowScript("(row) => !!row"), [], 20000, "profile B add-on row");
  assert.equal((await addonRowState()).enabled, "false", "profile B sees the account add-on disabled");
  await js(referenceRowScript("(row) => { row.querySelector('[role=switch]').click(); return true; }"));
  await waitFor(referenceRowScript("(row) => row.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true'"), [], 15000, "profile B enablement");
  aState = await apiAddonState(token, profileA);
  bState = await apiAddonState(token, profileB);
  assert.equal(aState.enabled, true, "profile A enablement is preserved after enabling profile B");
  assert.equal(bState.enabled, true, "profile B enablement persisted");

  // Restart the packaged application, sign in again and verify DB persistence, configuration and account playback/resume.
  await closeSession();
  await new Promise((resolve) => setTimeout(resolve, 400));
  await openSession();
  await waitText("Sign in to continue");
  await loginInApp(credentials.email, credentials.password);
  await selectProfileInApp("Packaged A");
  await openAddonsInApp();
  await waitFor(referenceRowScript("(row) => !!row"), [], 20000, "installed add-on after restart");
  assert.equal((await addonRowState()).enabled, "true", "profile A add-on stays enabled after restart");
  await js(referenceRowScript("(row) => { row.querySelector('.mv-provider-menu summary').click(); return true; }"));
  await waitFor(referenceRowScript("(row) => [...row.querySelectorAll('.mv-provider-menu-list button')].some((button) => button.textContent.trim() === 'Configure')"), [], 10000, "configure action");
  await js(referenceRowScript("(row) => { [...row.querySelectorAll('.mv-provider-menu-list button')].find((button) => button.textContent.trim() === 'Configure').click(); return true; }"));
  await waitFor("return !!document.querySelector('.mv-dialog')", [], 10000, "configuration dialog");
  assert.equal(await js("return document.querySelector('.mv-dialog input[type=text]').value"), "Account Packaged", "stored provider configuration restores after restart");
  await clickButton("Cancel", "document.querySelector('.mv-dialog')");
  await waitFor("return !document.querySelector('.mv-dialog')", [], 10000, "configuration dialog close");

  await js("const b = [...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Home')); b.click(); return true;");
  await waitFor("return !!document.querySelector('.mv-addon-shelf') && document.querySelector('.mv-addon-shelf').textContent.includes('Big Buck Bunny')", [], 30000, "account add-on shelf");
  await js("const shelf = document.querySelector('.mv-addon-shelf'); const poster = [...shelf.querySelectorAll('.mv-poster')].find((p) => p.textContent.includes('Big Buck Bunny')); poster.querySelector('.mv-poster-open').click(); return true;");
  await waitFor("return !!document.querySelector('.mv-addon-detail-page')", [], 25000, "account add-on detail");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await clickButton("Find sources");
  await waitFor("return !!document.querySelector('.mv-sources-section') && document.querySelector('.mv-sources-section').textContent.includes('Supported · HTTPS progressive')", [], 30000, "account supported source");
  await clickButton("Play", "document.querySelector('.mv-sources-section')");
  const playing = await waitPlaying(4);
  assert.ok(playing.position >= 4 && playing.duration > 0, "account playback advances native decoded media");
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;");
  await waitStopped();
  let syncedProgress = null;
  const syncDeadline = Date.now() + 20000;
  while (Date.now() < syncDeadline) {
    const page = await api("/v1/profiles/" + profileA + "/sync?after=0", { token });
    const entry = (page.entries ?? []).find((item) => item.kind === "progress" && item.item === "addon:org.movirune.reference:movie:tt9000001");
    if (entry && entry.value?.position >= 1) { syncedProgress = entry.value; break; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(syncedProgress && syncedProgress.position >= 1, "account playback progress persisted through sync after restart");
  await waitFor("return !!document.querySelector('.mv-addon-detail-page')", [], 20000, "detail page after account playback");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await clickButton("Find sources");
  await waitFor("return !!document.querySelector('.mv-sources-section') && [...document.querySelectorAll('.mv-sources-section button')].some((button) => button.textContent.trim().includes('Resume'))", [], 20000, "account resume action");
  await clickButton("Resume", "document.querySelector('.mv-sources-section')");
  let resumedStart = null;
  const resumeDeadline = Date.now() + 30000;
  while (Date.now() < resumeDeadline) {
    const status = await playbackStatus();
    if (status && status.duration > 0) { resumedStart = status; break; }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  assert.ok(resumedStart && resumedStart.position >= Math.max(1, playing.position - 2.5) && resumedStart.position < playing.duration, "account native playback resumes near the saved position, not from zero");
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;");
  await waitStopped();
  await closeSession();
  console.log("Packaged account add-on review, install, PostgreSQL persistence, account-wide visibility, profile isolation, config, restart, source discovery, native playback and sync/resume passed against " + provider);
}

async function guestFlow() {
  await openSession();
  await waitText("Continue as guest");
  await clickButton("Continue as guest");
  await waitFor("return !![...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons'))", [], 20000, "main navigation");
  await js("const b = [...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons')); b.click(); return true;");
  await waitFor("return document.querySelector('.mv-addons-view h1')?.textContent === 'Add-ons'", [], 15000, "Add-ons page");

  await clickButton("Install add-on");
  await waitFor("return !!document.querySelector('.mv-dialog.addon')");
  await new Promise((resolve) => setTimeout(resolve, 350));
  await settleAnimations();
  const inputGeometry = await modalGeometry(".mv-dialog.addon");
  assert.equal(inputGeometry.parent, "root", "packaged dialog portal attaches to root");
  assert.deepEqual(inputGeometry.overlay, { x: 0, y: 0, width: inputGeometry.viewport.width, height: inputGeometry.viewport.height }, "packaged overlay covers full viewport");
  assert.ok(inputGeometry.centerX <= 1 && inputGeometry.centerY <= 1, "packaged dialog centered: " + JSON.stringify(inputGeometry));
  assert.ok(inputGeometry.headerVisible && inputGeometry.footerVisible && !inputGeometry.overflow, "packaged dialog header/footer/overflow");
  assert.ok(inputGeometry.footerHeights.every((height) => Math.abs(height - 44) <= 0.5), "packaged footer action height 44");
  await fill(".mv-dialog input[type=url]", provider);
  await clickButton("Review manifest", "document.querySelector('.mv-dialog')");
  await waitFor("return document.querySelector('.mv-dialog h3')?.textContent.includes('Movirune Reference Provider')", [], 30000, "manifest review");
  await new Promise((resolve) => setTimeout(resolve, 350));
  await settleAnimations();
  const reviewGeometry = await modalGeometry(".mv-dialog.addon");
  assert.ok(reviewGeometry.dialog.width >= 600 && reviewGeometry.dialog.width <= 640, "packaged review dialog width: " + reviewGeometry.dialog.width);
  assert.ok(reviewGeometry.centerX <= 1 && reviewGeometry.centerY <= 1 && reviewGeometry.headerVisible && reviewGeometry.footerVisible && !reviewGeometry.overflow, "packaged review dialog layout");
  assert.ok(reviewGeometry.labels.some((label) => label.includes("Back")) && reviewGeometry.labels.some((label) => label.includes("Cancel")) && reviewGeometry.labels.some((label) => label.includes("Install add-on")), "packaged review footer actions");
  assert.ok((await bodyText()).includes("Native playback supports direct HTTPS progressive media URLs only"), "packaged review discloses actual playback transport support");
  assert.equal(await js("return document.querySelectorAll('.mv-dialog input[type=text]').length"), 1);
  await fill(".mv-dialog input[type=text]", "Guest Packaged");
  await fill(".mv-dialog input[type=password]", randomBytes(12).toString("hex"));
  await clickButton("Install add-on", "document.querySelector('.mv-dialog')");
  await waitFor("return !document.querySelector('.mv-dialog')", [], 30000, "guest install completion");
  await waitFor("return !!document.querySelector('.mv-toast') && document.querySelector('.mv-toast').textContent.includes('installed locally')", [], 10000, "guest install toast");
  await waitFor("return [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].some((row) => row.textContent.includes('Movirune Reference Provider'))", [], 15000, "installed guest row");
  assert.ok(await js("return document.body.innerText.includes('Add-on installed locally on this device.')"), "guest success notification shown");
  await js("const row = [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].find((row) => row.textContent.includes('Movirune Reference Provider')); row.querySelector('[role=switch]').click(); return true;");
  await waitFor("return [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].find((row) => row.textContent.includes('Movirune Reference Provider'))?.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true'", [], 15000, "guest provider enabled");

  // Restart packaged application while retaining guest state.
  await new Promise((resolve) => setTimeout(resolve, 400));
  await openSession();
  await waitText("Continue as guest");
  await clickButton("Continue as guest");
  await waitFor("return !![...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons'))", [], 20000, "restarted navigation");
  await js("const b = [...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Add-ons')); b.click(); return true;");
  await waitFor("return [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].some((row) => row.textContent.includes('Movirune Reference Provider'))", [], 20000, "persisted guest provider");
  assert.equal(await js("return [...document.querySelectorAll('.mv-addons-view .mv-provider-row')].find((row) => row.textContent.includes('Movirune Reference Provider')).querySelector('[role=switch]').getAttribute('aria-checked')"), "true", "guest provider stays enabled after app restart");
  await js(referenceRowScript("(row) => { row.querySelector('.mv-provider-menu summary').click(); return true; }"));
  await waitFor(referenceRowScript("(row) => [...row.querySelectorAll('.mv-provider-menu-list button')].some((button) => button.textContent.trim() === 'Configure')"), [], 10000, "guest configure action");
  await js(referenceRowScript("(row) => { [...row.querySelectorAll('.mv-provider-menu-list button')].find((button) => button.textContent.trim() === 'Configure').click(); return true; }"));
  await waitFor("return !!document.querySelector('.mv-dialog')", [], 10000, "guest configuration dialog");
  assert.equal(await js("return document.querySelector('.mv-dialog input[type=text]').value"), "Guest Packaged", "guest provider configuration survives app restart");
  await clickButton("Cancel", "document.querySelector('.mv-dialog')");
  await waitFor("return !document.querySelector('.mv-dialog')", [], 10000, "guest configuration close");
  await js("const b = [...document.querySelectorAll('.mv-sidebar nav button')].find((b) => b.textContent.includes('Home')); b.click(); return true;");
  await waitFor("return !!document.querySelector('.mv-addon-shelf') && document.querySelector('.mv-addon-shelf').textContent.includes('Big Buck Bunny')", [], 30000, "persisted add-on shelf");
  await js("const shelf = document.querySelector('.mv-addon-shelf'); const poster = [...shelf.querySelectorAll('.mv-poster')].find((p) => p.textContent.includes('Big Buck Bunny')); poster.querySelector('.mv-poster-open').click(); return true;");
  await waitFor("return !!document.querySelector('.mv-addon-detail-page') && document.contains(document.querySelector('.mv-addon-detail-page'))", [], 25000, "addon detail page");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await clickButton("Find sources");
  await waitFor("return !!document.querySelector('.mv-sources-section') && document.querySelector('.mv-sources-section').textContent.includes('Supported · HTTPS progressive')", [], 30000, "supported source");
  await waitFor("return document.querySelector('.mv-sources-section').textContent.includes('Unsupported transport')", [], 30000, "unsupported source indicator");
  assert.equal((await js("return document.querySelector('.mv-source-group h3')?.textContent || ''")).toLowerCase(), "movirune reference provider", "sources grouped by provider in packaged UI");
  await clickButton("Play", "document.querySelector('.mv-sources-section')");
  const playing = await waitPlaying(Math.min(4, 4));
  assert.ok(playing.position >= 4 && playing.duration > 0, "native packaged playback advances decoded media");
  assert.equal(playing.paused, false, "native player is actively playing");
  assert.ok(await js("return document.documentElement.innerText.includes('Movirune')"), "packaged app remains rendered during playback");
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;");
  await waitStopped();
  await waitFor("return !!document.querySelector('.mv-addon-detail-page')", [], 20000, "detail page after playback");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await clickButton("Find sources");
  await waitFor("return !!document.querySelector('.mv-sources-section') && [...document.querySelectorAll('.mv-sources-section button')].some((button) => button.textContent.trim().includes('Resume'))", [], 20000, "resume action after playback");
  await clickButton("Resume", "document.querySelector('.mv-sources-section')");
  let resumedStart = null;
  const resumeDeadline = Date.now() + 30000;
  while (Date.now() < resumeDeadline) {
    const status = await playbackStatus();
    if (status && status.duration > 0) { resumedStart = status; break; }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  assert.ok(resumedStart && resumedStart.position >= Math.max(1, playing.position - 2.5) && resumedStart.position < playing.duration, "native playback resumes near the saved position, not from zero");
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;");
  await waitStopped();
  await closeSession();
  console.log("Packaged guest add-on review, install, config, enable, restart persistence, source discovery, native playback and resume passed against " + provider);
}

try {
  if (mode === "guest") await guestFlow();
  else if (mode === "account") await accountFlow();
  else throw new Error("Unsupported PACKAGED_E2E_MODE: " + mode);
} finally {
  await closeSession();
}
