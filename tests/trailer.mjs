import { chromium } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const shots = process.env.CAPTURE_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const port = 5199;
const server = spawn(
  "pnpm",
  ["--filter", "@movirune/desktop", "exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk.toString()));
server.stderr.on("data", (chunk) => (serverOutput += chunk.toString()));
const browser = await chromium.launch();
try {
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/trailer-harness.html");
      if (response.ok) break;
    } catch {
      /* waiting for Vite */
    }
    if (Date.now() > deadline) throw new Error("Vite did not start: " + serverOutput);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(6000);
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const commands = [];
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith("trailer-command ")) commands.push(text);
    if (text === "trailer-frame-loaded") commands.push("loaded");
  });
  await page.route("https://www.youtube-nocookie.com/embed/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        '<!doctype html><html><body><script>console.log("trailer-frame-loaded");window.addEventListener("message",e=>{try{const d=JSON.parse(e.data);if(d.event==="command")console.log("trailer-command "+d.func+" "+JSON.stringify(d.args))}catch{}})</script></body></html>',
    }),
  );
  await page.goto("http://127.0.0.1:" + port + "/trailer-harness.html");
  await page.locator("#open").click();
  const dialog = page.locator(".floating-trailer");
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute("role"), "dialog");
  await page.locator(".floating-trailer iframe").waitFor();
  const src = await page.locator(".floating-trailer iframe").getAttribute("src");
  assert.match(src ?? "", /^https:\/\/www\.youtube-nocookie\.com\/embed\/abcDEF12345\?/);
  for (let i = 0; i < 40 && !commands.includes("loaded"); i++)
    await page.waitForTimeout(100);
  assert.ok(commands.includes("loaded"));
  await page.getByText("Loading trailer…", { exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Pause trailer", exact: true }).click();
  await page.getByRole("button", { name: "Mute trailer", exact: true }).click();
  await page.getByLabel("Trailer volume").fill("35");
  await page.getByRole("button", { name: "Expand trailer", exact: true }).click();
  assert.equal(await dialog.evaluate((el) => el.classList.contains("is-expanded")), true);
  assert.match(commands.join("\n"), /trailer-command pauseVideo/);
  assert.match(commands.join("\n"), /trailer-command mute/);
  assert.match(commands.join("\n"), /trailer-command setVolume \[35\]/);
  const external = page.getByRole("link", { name: "Open trailer externally", exact: true });
  assert.equal(await external.getAttribute("href"), "https://www.youtube.com/watch?v=abcDEF12345");
  assert.equal(await external.getAttribute("target"), "_blank");
  assert.equal(await external.getAttribute("rel"), "noreferrer");
  if (shots) await page.screenshot({ path: shots + "/cinematic-trailer.png" });
  await page.getByRole("button", { name: "Close trailer", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "open",
  );
  await page.locator("#open").click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "open",
  );
  await page.locator("#open-fallback").click();
  await dialog.waitFor();
  assert.equal(await page.locator(".floating-trailer iframe").count(), 0);
  await page.getByText("Trailer playback unavailable in the embedded player.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Open trailer externally", exact: true }).count(), 0);
  assert.deepEqual(failures, []);
  console.log("Floating trailer checks passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
