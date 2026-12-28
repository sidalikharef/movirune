import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve(process.env.MOVIRUNE_DIST || "apps/desktop/dist");
const baseline = process.env.MOVIRUNE_BASELINE === "1";
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  const page = await browser.newPage({ viewport: {width: 1366,height: 768}, reducedMotion: "reduce" });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    const guestKey = "__budget_guest";
    const catalogs = Array.from({length:10}, (_,i)=>({type:"movie",id:"cat"+i,name:"Budget shelf "+i,extra:[]}));
    const liveProgress = Object.fromEntries(Array.from({length:14},(_,i)=>["live:ch-fixture-"+i,{name:"live:ch-fixture-"+i,position:15,duration:30,completed:false}]));
    const guest = { saved:Array.from({length:12},(_,i)=>"tmdb:movie:"+(500+i)),favorites:[],collections:[],progress:{...liveProgress,"tmdb:movie:499":{name:"Resume fixture",position:180,duration:3600,completed:false}},hidden:[],providers:[],
      addons:[{origin:"https://provider.example/manifest.json",manifest:{id:"org.movirune.budget",name:"Budget provider",version:"1.0.0",types:["movie"],resources:["catalog","meta"],catalogs,configSchema:[],needsConfig:false,manifestVersion:1},enabled:true}] };
    localStorage.setItem(guestKey,JSON.stringify(guest));
    window.__budget = { details:[], catalogs:[] };
    const film = (id, name="Budget title "+id) => ({id:"tmdb:movie:"+id,Name:name,Date:"2024-01-01",Language:"en",Overview:"Synthetic fixture",Rating:7,Runtime:100,Poster:"/poster-"+id+".jpg",Backdrop:"/backdrop.jpg",Genres:["Drama"],Cast:[],Crew:[],Trailers:[],Seasons:[],Episodes:[],Related:[]});
    localStorage.setItem("movirune:media-cache:guest:local",JSON.stringify(Object.fromEntries(Object.keys(liveProgress).map(id=>[id,{...film(1),id,Name:id,Poster:undefined,Backdrop:undefined}]))));
    window.isTauri=true;
    window.__TAURI_INTERNALS__={invoke:async(command,args={})=>{
      if(command==="diagnostics")return {os:"linux",version:"test",revision:"test",graphics_compat:"default"};
      if(command==="account_origin")return "https://api.test";
      if(command==="account_environment_command")return "guest";
      if(command==="account_request"){
        if(args.path==="public/discovery"){
          const q=args.body;
          if(q.feed==="details"){window.__budget.details.push(q.id);return {Items:[film(q.id,q.id>=500&&q.id<512?"Saved title "+q.id:undefined)],More:false};}
          const base=(q.page||1)*100;
          return {Items:Array.from({length:24},(_,i)=>film(base+i+1)),More:(q.page||1)<2};
        }
        if(args.path==="public/person-search")return [];
        if(args.path==="me")throw {status:401};
        return {ok:true};
      }
      if(command==="guest_state"){if(args.value===null||args.value===undefined)return localStorage.getItem(guestKey);localStorage.setItem(guestKey,args.value);return null;}
      if(command==="addon_fetch"){
        const path=new URL(args.url).pathname;
        const match=path.match(/\/catalog\/movie\/(cat\d+)/);
        if(match){window.__budget.catalogs.push(match[1]);return JSON.stringify({metas:Array.from({length:12},(_,i)=>({id:"tt"+match[1].slice(3)+String(i).padStart(6,"0"),type:"movie",name:match[1]+" film "+i,year:"2024"}))});}
        return JSON.stringify({metas:[]});
      }
      if(command==="local_media_list"||command==="local_folders")return [];
      return null;
    }};
  });
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.hostname==="app.test"){const path=resolve(dist,url.pathname==="/"? "index.html":"."+url.pathname);return path.startsWith(dist+"/")&&existsSync(path)?route.fulfill({path}):route.fulfill({status:404,body:""});}
    if(url.hostname==="image.tmdb.org")return route.fulfill({status:200,contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="185" height="278"><rect width="100%" height="100%" fill="#36244c"/></svg>'});
    return route.abort();
  });
  await page.goto("https://app.test/");
  await page.getByRole("button",{name:/Continue as guest/i}).click();
  await page.locator(".mv-loading-screen").waitFor({state:"hidden"});
  await page.getByRole("button",{name:"View details",exact:true}).waitFor();
  await pause(600);
  if (!baseline) {
    await page.getByRole("button",{name:"Resume watching Budget title 499"}).waitFor();
    assert.equal(await page.locator(".mv-continue-card").count(),1,"legacy live rows do not crowd out real resumable titles");
    assert.equal(await page.getByText(/live:ch-fixture-/).count(),0,"never render raw live IDs in Continue Watching");
  }
  const initial=await page.evaluate(()=>({addonRequests:window.__budget.catalogs.length,libraryDetails:window.__budget.details.filter(id=>id>=500&&id<512).length}));
  if(!baseline){assert(initial.addonRequests<10,"offscreen addon catalogs must not all request at startup");assert.equal(initial.libraryDetails,0,"Home must not hydrate the entire library");}
  const last=page.locator(".mv-addon-shelf").filter({hasText:"Budget shelf 9"});
  await last.scrollIntoViewIfNeeded();
  await last.getByText("cat9 film 0",{exact:true}).waitFor();
  const fetched=await page.evaluate(()=>window.__budget.catalogs.filter(x=>x==="cat9").length);
  assert.equal(fetched,1,"visible add-on shelf loads once");
  await page.getByRole("button",{name:"Discover",exact:true}).click();
  await page.locator(".mv-discover-tabs").getByRole("button",{name:"Movies",exact:true}).click();
  const row=page.locator(".mv-discover-page .mv-row").first();
  await row.scrollIntoViewIfNeeded();
  const track = row.locator(".mv-rail-track").filter({has:page.locator(".mv-poster-open")});
  await row.getByRole("button",{name:/Scroll .* forward/}).waitFor();
  await row.getByRole("button",{name:/Scroll .* forward/}).click();
  const railCard = row.locator(".mv-poster-open").nth(6);
  await railCard.scrollIntoViewIfNeeded();
  const railBefore=await track.evaluate(el=>Math.abs(el.scrollLeft));
  assert(railBefore>20,"rail was scrolled before opening a film");
  await railCard.click();
  await page.locator(".mv-detail-hero").waitFor();
  await page.keyboard.press("Alt+ArrowLeft");
  await row.locator(".mv-poster-open").nth(6).waitFor();
  const railAfter=await track.evaluate(el=>Math.abs(el.scrollLeft));
  if(!baseline)assert(Math.abs(railAfter-railBefore)<5,"Back restores the exact horizontal rail offset");
  await row.getByRole("button",{name:"View all"}).click();
  await page.locator(".mv-catalogue-page .mv-grid .mv-poster").first().waitFor();
  await page.getByRole("button",{name:"Load more",exact:true}).click();
  await page.locator(".mv-catalogue-page .mv-grid .mv-poster").nth(47).waitFor();
  const card=page.locator(".mv-catalogue-page .mv-grid .mv-poster-open").nth(42);
  await card.scrollIntoViewIfNeeded();
  const main=page.locator("#movirune-main");
  const offset=await main.evaluate(el=>el.scrollTop);
  await card.click();
  await page.locator(".mv-detail-hero").waitFor();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.locator(".mv-catalogue-page .mv-grid .mv-poster").nth(47).waitFor();
  await pause(150);
  const restored=await main.evaluate(el=>el.scrollTop);
  if(!baseline)assert(Math.abs(restored-offset)<12,"paged catalogue restores the deep scroll position");
  await page.getByRole("button",{name:"My Library",exact:true}).click();
  if (!baseline) {
    await page.getByRole("button",{name:"Resume watching Budget title 499"}).waitFor();
    await page.getByRole("tab",{name:"History",exact:true}).click();
    await page.getByText("Live broadcast · no resume position").first().waitFor();
    assert.equal(await page.getByText("Live TV channel",{exact:true}).count(),14,"legacy live history retained with a non-movie fallback");
    assert.equal(await page.getByText(/live:ch-fixture-/).count(),0,"history has no raw live IDs");
    assert.equal(await page.getByRole("button",{name:"Open Live TV",exact:true}).count(),14,"live entries go to Live TV instead of movie details");
    const retained=await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem("__budget_guest")).progress).length);
    assert.equal(retained,15,"migration did not delete user progress");
  }
  await page.getByRole("tab",{name:/Watchlist/}).click();
  await page.getByText("Saved title 511",{exact:true}).waitFor();
  const library=await page.evaluate(()=>window.__budget.details.filter(id=>id>=500&&id<512).length);
  assert(library>=12,"library still hydrates saved metadata when opened");
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({initial,lastCatalogRequests:fetched,railBefore:Math.round(railBefore),railAfter:Math.round(railAfter),catalogueScroll:Math.round(offset),restored:Math.round(restored),libraryDetails:library},null,2));
} finally { await browser.close(); }
