import assert from "node:assert/strict";
import {test} from "node:test";
import {selectDownloads, selectReleaseCatalog, fetchDownloads, releasesPage, releasesApi, commands} from "../apps/website/app/live-releases";
function asset(tag: string, name: string) { return {name, browser_download_url: `${releasesPage}/download/${tag}/${name}`, state: "uploaded", size: 123}; }
function release(tag: string, filenames: string[], extras: Record<string, unknown> = {}) { return {tag_name: tag, html_url: `${releasesPage}/tag/${tag}`, name: `Release ${tag}`, published_at: "2026-12-29T12:00:00Z", prerelease: tag.includes("-"), draft: false, body: "- Added a feature\n- Fixed a bug", assets: filenames.map(name => asset(tag, name)), ...extras}; }
const exe=(v:string)=>`Movirune_${v}_x64-setup.exe`, rpm=(v:string)=>`Movirune-${v}-1.x86_64.rpm`;
test("newest published version per format includes prereleases and excludes drafts and missing assets",()=>{
  const selected=selectDownloads([
    release("v0.2.0-rc.9",[exe("0.2.0"),rpm("0.2.0"),"SHA256SUMS"]),
    release("v0.2.0-rc.10",[exe("0.2.0"),"SHA256SUMS"]),
    release("v9.0.0",[exe("9.0.0"),"SHA256SUMS"],{draft:true}),
    release("v0.3.0",[exe("0.3.0")]),
    release("v0.1.0",["Movirune_0.1.0_amd64.deb","SHA256SUMS"]),
  ]);
  assert.equal(selected.exe?.tag,"v0.2.0-rc.10"); assert.equal(selected.rpm?.tag,"v0.2.0-rc.9"); assert.equal(selected.deb?.tag,"v0.1.0"); assert.equal(selected.msi,undefined); assert.equal(selected.exe?.prerelease,true);
  assert.equal(selected.rpm?.checksumsUrl,`${releasesPage}/download/v0.2.0-rc.9/SHA256SUMS`);
  assert.equal(commands["rpm-install"].render(selected.rpm!.filename),'sudo dnf install "./Movirune-0.2.0-1.x86_64.rpm"');
});
test("stable version outranks its own prerelease but does not imply signing",()=>{
  const d=selectDownloads([release("v1.0.0-rc.17",[exe("1.0.0"),"SHA256SUMS"]),release("v1.0.0",[exe("1.0.0"),"SHA256SUMS"])]);
  assert.equal(d.exe?.tag,"v1.0.0"); assert.equal(d.exe?.prerelease,false); assert.equal("signed" in d.exe!,false);
});
test("reject untrusted or deceptive URLs, malformed tags, unsigned checksum links and wrong architectures",()=>{
  const tag="v1.0.0"; const d=selectDownloads([release(tag,[],{assets:[asset(tag,"SHA256SUMS"),{...asset(tag,exe("1.0.0")),browser_download_url:"https://github.com.evil.example/payload.exe"},{...asset(tag,rpm("1.0.0")),browser_download_url:`${releasesPage}/download/${tag}/${rpm("1.0.0")}?redirect=evil`},asset(tag,"Movirune_1.0.0_arm64.deb"),asset(tag,"Other_1.0.0_x64-setup.exe"),{...asset(tag,"Movirune_1.0.0_x64_en-US.msi"),state:"new"}]}),release("v2.0.0",[exe("2.0.0"),"SHA256SUMS"],{html_url:"https://evil.test/"}),release("bad/tag",[exe("1.0.0"),"SHA256SUMS"])]);
  assert.deepEqual(d,{});
});
test("catalog notes retain literal text and bound date/title/body, reject unpublished entries",()=>{
  const malicious='<img src=x onerror="alert(1)">'; const {releases}=selectReleaseCatalog([release("v1.0.0",[],{name:malicious,body:malicious+"x".repeat(4000)}),release("v0.9.0",[],{name:null,body:null}),release("v2.0.0",[],{published_at:null})]);
  assert.equal(releases.length,2);assert.equal(releases[0].title,malicious);assert.equal(releases[0].date,"2026-12-29");assert(releases[0].body.startsWith(malicious));assert.equal(releases[0].body.length,3000);assert.equal(releases[0].truncated,true);assert.equal(releases[1].body,"");assert.equal(releases[1].title,"v0.9.0");
});
test("request is public, bounded and fails closed on 403 or malformed catalog",async()=>{
  await assert.rejects(fetchDownloads(async(input,init)=>{assert.equal(input,releasesApi);assert.equal(init?.credentials,"omit");assert.equal(init?.redirect,"error");return new Response("{}",{status:403});}),/unavailable/);
  await assert.rejects(fetchDownloads(async()=>new Response('{"message":"bad"}')),/Invalid release catalog/);
  assert.deepEqual(await fetchDownloads(async()=>new Response("[]")),{downloads:{},releases:[]});
});

test("APK slots are distinct, match version, and require official uploaded release checksums",()=>{
  const tag="v0.1.2-rc.2"; const result=selectDownloads([release(tag,["Movirune-0.1.2-android.apk","Movirune-0.1.2-android-tv.apk","SHA256SUMS"]),release("v0.2.0",["Movirune-0.1.0-android.apk","Movirune-0.2.0-android-tv.apk"]),release("v0.3.0",["Movirune-0.1.2-android.apk","movirune-0.3.0-other.apk","SHA256SUMS"])]);
  assert.equal(result.android?.filename,"Movirune-0.1.2-android.apk"); assert.equal(result["android-tv"]?.filename,"Movirune-0.1.2-android-tv.apk");
  assert.equal(result.android?.tag,tag); assert.equal(result["android-tv"]?.checksumsUrl,`${releasesPage}/download/${tag}/SHA256SUMS`);
});
