import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";

// Synthetic metadata only: no real provider, playback, account service or media.
const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const baseline = process.env.MOVIRUNE_BASELINE === "1";
const fixtureImage = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8S8AAAAASUVORK5CYII=", "base64");
const media = Array.from({ length: 24 }, (_, i) => ({
  id: "tmdb:movie:" + (i + 1), Name: "Synthetic title " + (i + 1), Date: "2024-03-01",
  Language: "en", Overview: "Synthetic layout fixture.", Rating: 7.1, Runtime: 100,
  Poster: "/poster.jpg", Backdrop: "/backdrop.jpg", Logo: "", Genres: ["Drama"],
  Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: []
}));
const launch = { headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] };
if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(launch);
const samples = [];
const sizes = Object.fromEntries(["js","css"].map(ext => {
  const files = readdirSync(resolve(dist,"assets")).filter(name => name.endsWith("." + ext));
  const contents = files.map(name => readFileSync(resolve(dist,"assets",name)));
  return [ext, { raw: contents.reduce((n,b)=>n+b.length,0), gzip: contents.reduce((n,b)=>n+gzipSync(b).length,0) }];
}));
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
try {
  for (let i=0;i<3;i++) {
    const context=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:"reduce"});
    const page=await context.newPage();
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    const discovery=[];let entered=false;
    await page.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.hostname==="app.test"){
        const path=resolve(dist,url.pathname==="/"?"index.html":"."+url.pathname);
        if(!path.startsWith(dist+"/")||!existsSync(path))return route.fulfill({status:404,body:""});
        return route.fulfill({path});
      }
      if(url.hostname==="image.tmdb.org")return route.fulfill({status:200,contentType:"image/png",body:fixtureImage});
      if(url.hostname==="api.test"){
        if(url.pathname.endsWith("/discovery")){
          const q=route.request().postDataJSON();
          discovery.push({entered,q});
          // Emulate a slow unrelated anime provider without slowing the home feed.
          if(q.genre===16&&q.originalLanguage==="ja")await sleep(1800);
          else await sleep(45);
          const selected=q.feed==="details"?[media.find(x=>x.id.endsWith(":"+q.id))??media[0]]:media;
          return route.fulfill({json:{Items:selected,More:false}}).catch(()=>{});
        }
        return route.fulfill({json:{ok:true}});
      }
      return route.abort(); // Never allow any real external request.
    });
    const start=performance.now();
    await page.goto("https://app.test/");
    await page.getByRole("button",{name:/Continue as guest/i}).waitFor();
    const authMs=performance.now()-start;
    // Observe requests during the auth view before entering guest shell.
    await sleep(150);
    const begin=performance.now();
    entered=true;
    await page.getByRole("button",{name:/Continue as guest/i}).click();
    await page.locator(".mv-sidebar").waitFor();
    await page.locator(".mv-loading-screen").waitFor({state:"hidden",timeout:10000});
    const shellMs=performance.now()-begin;
    await page.getByRole("button",{name:"View details",exact:true}).waitFor({timeout:10000});
    const heroMs=performance.now()-begin;
    const startup=discovery.slice();
    const session=await context.newCDPSession(page);
    await session.send("Performance.enable");
    await sleep(200);
    const before=await session.send("Performance.getMetrics");
    const nav=performance.now();
    await page.getByRole("button",{name:"Movies",exact:true}).click();
    await page.getByRole("heading",{name:"Movies",exact:true}).waitFor();
    await page.locator(".mv-catalog-page .mv-poster").first().waitFor();
    const moviesMs=performance.now()-nav;
    const main=page.locator("#movirune-main");
    await main.evaluate(el=>{el.scrollTop=600;});
    await page.waitForFunction(()=>document.querySelector("#movirune-main").scrollTop>100);
    const offset=await main.evaluate(el=>el.scrollTop);
    await page.getByRole("button",{name:"Home",exact:true}).click();
    await page.getByRole("button",{name:"View details",exact:true}).waitFor();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.getByRole("heading",{name:"Movies",exact:true}).waitFor();
    await page.locator(".mv-catalog-page .mv-poster").first().waitFor();
    let restored=false;
    try{await page.waitForFunction(expected=>Math.abs(document.querySelector("#movirune-main").scrollTop-expected)<5,offset,{timeout:1500});restored=true;}catch{}
    await page.locator(".mv-catalog-page .mv-poster-open").first().click();
    await page.keyboard.press("Control+k");
    let shortcut=false;
    try {await page.getByLabel("Search movies, series and people").waitFor({timeout:1200});shortcut=true;}catch{}
    const after=await session.send("Performance.getMetrics");
    const metric=(m,name)=>m.metrics.find(x=>x.name===name)?.value??null;
    samples.push({authMs:Math.round(authMs),shellMs:Math.round(shellMs),heroMs:Math.round(heroMs),moviesMs:Math.round(moviesMs),
      preAuthDiscovery:startup.filter(x=>!x.entered).length,
      startupAnime:startup.filter(x=>x.q.genre===16&&x.q.originalLanguage==="ja").length,
      startupRequests:startup.length,restored,shortcut,
      heapAfter:metric(after,"JSHeapUsedSize"),
      taskMs:Math.round((metric(after,"TaskDuration")-metric(before,"TaskDuration"))*1000)});
    assert.deepEqual(errors,[]);
    // Exercise real horizontal shelf movement, rather than making the entire
    // application use CSS smooth scrolling (which would delay back restoration).
    if (!baseline && i === 0) {
      await page.getByRole("button",{name:"Home",exact:true}).click();
      await page.waitForFunction(()=>[...document.querySelectorAll(".mv-rail-shell")].some(shell=>{
        const track=shell.querySelector(".mv-rail-track");
        return track && track.scrollWidth>track.clientWidth+20;
      }),{timeout:10000});
      // Select an actually overflowing shelf, since some recommendations are short.
      const candidates=page.locator(".mv-rail-shell");
      let target;
      for(let j=0;j<await candidates.count();j++){
        const candidate=candidates.nth(j);
        if(await candidate.locator(".mv-rail-track").evaluate(el=>el.scrollWidth>el.clientWidth+20).catch(()=>false)){target=candidate;break;}
      }
      assert(target,"overflowing shelf");
      await target.scrollIntoViewIfNeeded();await target.hover();
      const track=target.locator(".mv-rail-track");
      const previous=target.getByRole("button",{name:/Scroll .* backward/,includeHidden:true});
      const next=target.getByRole("button",{name:/Scroll .* forward/,includeHidden:true});
      for(const direction of ["ltr","rtl"]){
        await page.evaluate(dir=>{document.documentElement.dir=dir;},direction);
        await track.evaluate(el=>{el.scrollLeft=0;});
        await previous.waitFor({state:"attached"});
        await page.waitForFunction(()=>[...document.querySelectorAll(".mv-rail-track")].some(el=>Math.abs(el.scrollLeft)<2));
        // Edge measurements are frame-coalesced.
        await page.waitForTimeout(60);
        assert(await previous.isDisabled(),direction+" logical beginning disables backward");
        assert(!(await next.isDisabled()),direction+" logical beginning enables forward");
        await next.click();
        const moved=await track.evaluate(el=>Math.abs(el.scrollLeft));
        assert(moved>20,direction+" arrow moved the track");
        await previous.click();
        assert((await track.evaluate(el=>Math.abs(el.scrollLeft)))<moved,direction+" backward moved toward start");
      }
    }
    await context.close();
  }
  if(!baseline) for(const sample of samples){
    assert.equal(sample.preAuthDiscovery,0,"does not fetch discovery before an authorized guest/profile view");
    assert.equal(sample.startupAnime,0,"unrelated anime feed not loaded for guest startup");
    assert.ok(sample.restored,"back navigation restores scroll after cached card grid");
    assert.ok(sample.shortcut,"search shortcut leaves detail and opens search");
  }
  console.log(JSON.stringify({sizes,samples},null,2));
} finally {await browser.close();}
