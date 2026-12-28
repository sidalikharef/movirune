import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

// A real Chromium scroll/navigation interaction with entirely synthetic assets.
// This measures main-thread/frame pacing, not native GTK/NVIDIA compositor FPS.
const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const baseline = process.env.MOVIRUNE_BASELINE === "1";
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function mockTitle(i) {
  return { id: "tmdb:movie:" + i, Name: "Synthetic film " + i, Date: "2024-03-01", Language: "en", Overview: "A fictional catalogue fixture for measuring interaction and scroll layout.", Rating: 8, Runtime: 100, Poster: "/poster-" + i + ".jpg", Backdrop: "/backdrop-" + i + ".jpg", Genres: ["Drama"], Cast: [], Crew: [], Trailers: [], Seasons: [], Episodes: [], Related: [] };
}
function artwork(path) {
  const id = Number(path.match(/-(\d+)\./)?.[1] || 1);
  const backdrop = path.includes("backdrop");
  const [w,h] = backdrop ? [1280,720] : path.includes("/w185/") ? [185,278] : [342,513];
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+id%360+' 45% 21%)"/>'+Array.from({length:48},(_,n)=>'<circle cx="'+((id*13+n*89)%w)+'" cy="'+((id*7+n*43)%h)+'" r="'+(30+n%70)+'" fill="hsl('+((id+n*21)%360)+' 56% 48%)" opacity=".28"/>').join("")+'</svg>';
}
const samples=[];
try {
  for (let i=0;i<3;i++) {
    const context=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:"no-preference"});
    const page=await context.newPage();
    const session=await context.newCDPSession(page);
    if(process.env.MOVIRUNE_CPU_THROTTLE)await session.send("Emulation.setCPUThrottlingRate",{rate:Number(process.env.MOVIRUNE_CPU_THROTTLE)});
    const errors=[]; let imageRequests=0, smallPosterRequests=0; page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.hostname==="app.test"){
        const path=resolve(dist,url.pathname==="/"? "index.html":"."+url.pathname);
        if(!path.startsWith(dist+"/")||!existsSync(path))return route.fulfill({status:404,body:""});
        return route.fulfill({path});
      }
      if(url.hostname==="image.tmdb.org"){ imageRequests++; if(url.pathname.includes("/w185/"))smallPosterRequests++; return route.fulfill({status:200,contentType:"image/svg+xml",body:artwork(url.pathname)}); }
      if(url.hostname==="api.test"){
        if(url.pathname.endsWith("/discovery")){
          const q=route.request().postDataJSON();
          const seed=[...JSON.stringify(q)].reduce((n,c)=>((n*31+c.charCodeAt(0))>>>0),0)%10000;
          await pause(q.feed==="details"?350:40);
          const Items=q.feed==="details"? [{...mockTitle(Number(q.id)),Related:Array.from({length:24},(_,j)=>mockTitle(seed+j+1))}]:Array.from({length:24},(_,j)=>mockTitle(seed+j+1));
          return route.fulfill({json:{Items,More:false}}).catch(()=>{});
        }
        return route.fulfill({json:{ok:true}});
      }
      return route.abort();
    });
    await page.goto("https://app.test/");
    await page.getByRole("button",{name:/Continue as guest/i}).click();
    await page.locator(".mv-loading-screen").waitFor({state:"hidden",timeout:10000});
    await page.getByRole("button",{name:"Discover",exact:true}).click();
    const tabs=page.locator(".mv-discover-tabs");
    await tabs.getByRole("button",{name:"Movies",exact:true}).click();
    await page.locator(".mv-discover-page .mv-poster-open").first().waitFor();
    await page.locator(".mv-discover-page .mv-poster-open img[src]").first().waitFor();
    const main=page.locator("#movirune-main");
    // Real wheel gestures over the main scroll view; collect actual RAF intervals.
    await page.mouse.move(1100,680);
    await session.send("Performance.enable");
    const before=await session.send("Performance.getMetrics");
    const initialImages=imageRequests;
    await page.evaluate(()=>{
      window.__motion={frames:[],last:0,run:true,long:[]};
      const sample=t=>{const s=window.__motion;if(s.last)s.frames.push(t-s.last);s.last=t;if(s.run)requestAnimationFrame(sample);};
      requestAnimationFrame(sample);
      if(typeof PerformanceObserver==="function" && PerformanceObserver.supportedEntryTypes.includes("longtask")){
        const p=new PerformanceObserver(list=>window.__motion.long.push(...list.getEntries().map(x=>x.duration)));p.observe({type:"longtask"});window.__motion.observer=p;
      }
    });
    for(let j=0;j<28;j++){await page.mouse.wheel(0,j<14?170:-170);await pause(24);}
    await pause(200);
    const scrollImages=imageRequests-initialImages;
    const frames=await page.evaluate(()=>{const s=window.__motion;s.run=false;s.observer?.disconnect();return{frames:s.frames,long:s.long};});
    const after=await session.send("Performance.getMetrics");
    const metric=(m,name)=>m.metrics.find(x=>x.name===name)?.value??0;
    const tasks=Math.round(1000*(metric(after,"TaskDuration")-metric(before,"TaskDuration")));
    const layout=Math.round(1000*(metric(after,"LayoutDuration")-metric(before,"LayoutDuration")));
    const sorted=frames.frames.sort((a,b)=>a-b);
    assert(sorted.length>=10,"scroll sampled real animation frames");
    // Navigate to a card below the first shelf. The clicked summary must appear
    // before its deliberately slower detail response and return to the same tab.
    const row=page.locator(".mv-discover-page .mv-row").nth(2);
    await row.scrollIntoViewIfNeeded();
    const track=row.locator(".mv-rail-track");
    const forward=row.getByRole("button",{name:/Scroll .* forward/});
    await forward.waitFor();
    await forward.click();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".mv-rail-track")).some(el=>el.scrollLeft>100));
    await page.waitForTimeout(350);
    assert(await track.evaluate(el=>el.scrollLeft)>100,"horizontal rail completes smooth scroll");
    const backward=row.getByRole("button",{name:/Scroll .* backward/});
    await backward.click();
    let railReturned=false;
    try { await page.waitForFunction(el=>Math.abs(el.scrollLeft)<5,await track.elementHandle(),{timeout:2000}); railReturned=true; } catch {}
    if(!baseline)assert(railReturned,"horizontal rail returns without stalling");
    const poster=row.locator(".mv-poster-open").first();
    await poster.waitFor();
    await poster.scrollIntoViewIfNeeded();
    const scroll=await main.evaluate(el=>el.scrollTop);
    const title=(await poster.getAttribute("aria-label")).replace(/^Open /,"");
    await page.evaluate(()=>{document.addEventListener("click",()=>{window.__click=performance.now();},{capture:true,once:true});});
    await poster.click();
    await page.locator(".mv-detail-hero").getByRole("heading",{name:title,exact:true}).waitFor({timeout:5000});
    const detailMs=await page.evaluate(()=>performance.now()-window.__click);
    await page.waitForTimeout(420);
    await page.keyboard.press("Alt+ArrowLeft");
    await page.locator(".mv-discover-page").waitFor();
    const selected=await tabs.locator("button.active").innerText();
    await page.waitForTimeout(250);
    const restored=await main.evaluate(el=>el.scrollTop);
    const surfaceAnimation=await page.locator(".mv-discover-page").evaluate(el=>getComputedStyle(el).animationName);
    samples.push({frames:sorted.length,p95:Math.round(sorted[Math.floor(sorted.length*.95)]),over33:sorted.filter(x=>x>33.5).length,max:Math.round(sorted.at(-1)),longTasks:frames.long.length,initialImages,scrollImages,smallPosterRequests,taskMs:tasks,layoutMs:layout,detailMs:Math.round(detailMs),selected,railReturned,scroll:Math.round(scroll),restored:Math.round(restored),surfaceAnimation});
    assert.deepEqual(errors,[]);
    if(!baseline){
      assert.equal(selected,"Movies","return to selected Discover tab");
      assert(Math.abs(restored-scroll)<12,"restore Discover scroll location");
      assert.equal(surfaceAnimation,"none","avoid whole-catalogue compositing");
      assert(detailMs<330,"selected summary appears before delayed response");
    }
    await context.close();
  }
  console.log(JSON.stringify(samples,null,2));
} finally { await browser.close(); }
