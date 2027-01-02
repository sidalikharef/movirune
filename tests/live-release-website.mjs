import {chromium} from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import {resolve} from "node:path";
const site = "https://movirune.sidalikharef.cc";
const github = "https://github.com/sidalikharef/movirune/releases";
const api = "https://api.github.com/repos/sidalikharef/movirune/releases?per_page=100";
const root = resolve("apps/website/out");
const malicious='<img src=x onerror="window.releaseXss=true">';
const asset=(tag,name,url=`${github}/download/${tag}/${name}`)=>({name,browser_download_url:url,state:"uploaded",size:100});
const release=(tag,assets,body)=>({tag_name:tag,name:`Version ${tag}`,html_url:`${github}/tag/${tag}`,published_at:"2026-12-29T12:00:00Z",prerelease:tag.includes("-"),draft:false,body,assets:[...assets,asset(tag,"SHA256SUMS")]});
const fixture=[release("v0.2.0-rc.2",[asset("v0.2.0-rc.2","Movirune_0.2.0_x64-setup.exe"),asset("v0.2.0-rc.2","Movirune_0.2.0_amd64.AppImage","https://evil.example/payload"),asset("v0.2.0-rc.2","Movirune-0.2.0-android.apk"),asset("v0.2.0-rc.2","Movirune-0.2.0-android-tv.apk")],malicious),release("v0.1.1",[asset("v0.1.1","Movirune-0.1.1-1.x86_64.rpm")],null)];
let browser;
async function verifyWindowsGallery(page) {
 const gallery=page.locator("#windows-screenshots [data-windows-gallery]");
 assert.equal(await gallery.count(),1);
 assert.equal(await gallery.locator("img").count(),4);
 assert.match(await gallery.textContent(),/Actual Windows desktop captures/);
 assert.match(await gallery.textContent(),/does not supply copyrighted media/);
 const expected=[["title-details",1437],["profiles",1440],["profile-pin",1440],["source-chooser",1440]];
 for(const [i,img] of (await gallery.locator("img").all()).entries()){
  const [name,width]=expected[i];
  await img.scrollIntoViewIfNeeded();
  await img.evaluate(el=>el.decode());
  assert.equal(await img.getAttribute("src"),`/images/platforms/windows/${name}.webp`);
  assert.equal(await img.locator("..").getAttribute("href"),await img.getAttribute("src"));
  assert.equal(await img.evaluate(el=>el.naturalWidth),width);
  assert.equal(await img.evaluate(el=>el.naturalHeight),1080);
 }
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
async function pageFor(status, payload, width=390, javascript=true){
 browser=await chromium.launch(process.env.WEBSITE_CHROMIUM_EXECUTABLE?{executablePath:process.env.WEBSITE_CHROMIUM_EXECUTABLE}:{});
 const context=await browser.newContext({viewport:{width,height:900},reducedMotion:"reduce",javaScriptEnabled:javascript});
 const page=await context.newPage(); let calls=0;
 await page.route("**/*", route=>{
   const url=new URL(route.request().url());
   if(url.href===api){calls++;assert(!route.request().headers()["authorization"]);return route.fulfill({status,contentType:"application/json",body:JSON.stringify(payload),headers:{"Access-Control-Allow-Origin":"*"}});}
   if(url.origin!==site)return route.abort();
   const file=resolve(root,"."+url.pathname+(url.pathname.endsWith("/")?"index.html":""));
   return file.startsWith(root+"/")&&fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404});
 });
 return {context,page,calls:()=>calls};
}
try{
 for(const width of [320,390,1440]){
  const {context,page,calls}=await pageFor(200,fixture,width);
  await page.goto(site+"/downloads/");
  await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live GitHub catalog'));
  assert.equal(calls(),1);
  assert.equal(await page.locator('[data-release-slot="exe"] a.button').getAttribute('href'),`${github}/download/v0.2.0-rc.2/Movirune_0.2.0_x64-setup.exe`);
  assert.equal(await page.locator('[data-release-slot="rpm"] a.button').getAttribute('href'),`${github}/download/v0.1.1/Movirune-0.1.1-1.x86_64.rpm`);
  assert.equal(await page.locator('[data-release-slot="rpm"] a').filter({hasText:"SHA256SUMS"}).getAttribute("href"),`${github}/download/v0.1.1/SHA256SUMS`);
  assert((await page.locator('[data-release-command="rpm-install"]').textContent()).includes('Movirune-0.1.1-1.x86_64.rpm'));
  assert((await page.locator('[data-release-command="msi-install"]').textContent()).includes("No matching package"));
  assert.equal(await page.locator('[data-release-slot="appimage"] a.button').count(),0);
  assert.equal(await page.locator('[data-release-slot="android"] a.button').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android.apk`);
  assert.equal(await page.locator('[data-release-slot="android-tv"] a.button').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android-tv.apk`);
  assert.equal(await page.locator('a[href*="evil.example"]').count(),0);
  assert.equal(await page.locator('[data-release-fallback-only]:visible').count(),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(site+"/");await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live GitHub catalog'));
  assert.equal(await page.locator('[data-release-slot="exe"] a').getAttribute('href'),`${github}/download/v0.2.0-rc.2/Movirune_0.2.0_x64-setup.exe`);
  await page.locator('[data-release-history] summary').first().click();
  assert((await page.locator('[data-release-history] .live-release-notes').first().textContent()).includes(malicious));
  assert.equal(await page.locator('[data-release-history] img').count(),0);
  assert.equal(await page.evaluate(()=>window.releaseXss===true),false);
  assert((await page.locator('[data-release-history] summary').first().textContent()).includes('2026-12-29'));
  await page.locator('[data-release-history] summary').nth(1).click();
  assert((await page.locator('[data-release-history] .live-release-notes').nth(1).textContent()).includes('No notes supplied'));
  assert.equal(await page.locator('.device-showcase [data-release-slot="android"] a').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android.apk`);
  assert.equal(await page.locator('.device-showcase [data-release-slot="android-tv"] a').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android-tv.apk`);
  await verifyWindowsGallery(page);
  assert.equal(await page.locator(".desktop-feature img").getAttribute("src"),"/images/platforms/windows/title-details.webp");
  const homeCapture=page.locator(".tv-feature img");
  await homeCapture.scrollIntoViewIfNeeded();
  await homeCapture.evaluate(img=>img.decode());
  assert.equal(await homeCapture.evaluate(img=>img.naturalWidth),1920);
  const homeGallery=page.locator("[data-mobile-gallery]");
  assert.equal(await homeGallery.locator("img").count(),2);
  assert.match(await homeGallery.textContent(),/Real iPhone development captures/);
  assert.match(await homeGallery.textContent(),/not a capture of the Android APK/);
  for(const img of await homeGallery.locator("img").all()){
    await img.scrollIntoViewIfNeeded();
    await img.evaluate(img=>img.decode());
    assert(await img.evaluate(img=>img.naturalWidth>=710 && img.naturalHeight>img.naturalWidth));
    assert.equal(await img.locator("..").getAttribute("href"),await img.getAttribute("src"));
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(site+"/platforms/");
  await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live GitHub catalog'));
  assert.equal(await page.locator('#android [data-release-slot="android"] a.button').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android.apk`);
  assert.equal(await page.locator('#android-tv [data-release-slot="android-tv"] a.button').getAttribute("href"),`${github}/download/v0.2.0-rc.2/Movirune-0.2.0-android-tv.apk`);
  await verifyWindowsGallery(page);
  const capture=page.locator(".platform-capture img");
  await capture.scrollIntoViewIfNeeded();
  await capture.evaluate(img=>img.decode());
  assert.equal(await capture.evaluate(img=>img.naturalWidth),1920);
  const gallery=page.locator("#mobile-screenshots [data-mobile-gallery]");
  assert.equal(await gallery.locator("img").count(),5);
  assert.match(await gallery.textContent(),/not a capture of the Android APK/);
  const captures=["onboarding.png","discover.jpg","series.jpg","anime.jpg","login.png"];
  for(const [i,img] of (await gallery.locator("img").all()).entries()){
    await img.scrollIntoViewIfNeeded();
    await img.evaluate(img=>img.decode());
    assert.equal(await img.getAttribute("src"),"/images/mobile/"+captures[i]);
    assert.equal(await img.locator("..").getAttribute("href"),"/images/mobile/"+captures[i]);
    assert.equal(await img.evaluate(img=>img.naturalWidth),captures[i].endsWith(".png")?946:710);
    assert.equal(await img.evaluate(img=>img.naturalHeight),captures[i].endsWith(".png")?2048:1536);
    assert(fs.readFileSync(resolve(root,"images/mobile",captures[i])).equals(fs.readFileSync(resolve("docs/screenshots/mobile",captures[i]))));
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(site+"/releases/");await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live GitHub catalog'));
  assert.equal(await page.locator('[data-release-history] summary').count(),2);
  await browser.close(); console.log(width,"live links, old format fallback, malicious notes and missing notes passed");
 }
 for(const javascript of [true,false]){
  const {context,page,calls}=await pageFor(403,{},390,javascript);await page.goto(site+"/downloads/");
  if(javascript)await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live catalog unavailable'));
  assert((await page.locator('[data-release-slot="exe"] a').first().getAttribute('href')).includes('/v0.1.2-rc.1/'));
  assert.equal(await page.locator('[data-release-slot="android"] a.button').count(),0);
  assert.equal(await page.locator('[data-release-slot="android-tv"] a.button').count(),0);
  assert(await page.locator('[data-release-fallback-only]').first().isVisible());assert.equal(calls(),javascript?1:0);
  await page.goto(site+"/platforms/");
  if(javascript)await page.waitForFunction(()=>document.querySelector('[data-release-status]').textContent.includes('Live catalog unavailable'));
  for (const slot of ["android","android-tv"]) assert.equal(await page.locator(`[data-release-slot="${slot}"] a`).getAttribute("href"),"/downloads/#android-devices");
  assert.equal(await page.locator("#mobile-screenshots img").count(),5);
  await browser.close(); console.log(javascript?"403 rate-limit fallback passed":"no-JS fallback passed");
 }
}finally{await browser?.close();}
