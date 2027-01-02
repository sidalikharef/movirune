/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {relatedTitles} from "../src/tv-policy.ts";
const adult={id:"adult",name:"Fixture",avatar:"space",locked:false,max_age:18};
test("recommendations are bounded, deduplicated and hidden on kids or restricted profiles",()=>{
 const raw=[{id:"tmdb:movie:7",Name:"Current"},{id:"tmdb:movie:8",Name:"Other"},{id:"tmdb:movie:8",Name:"Duplicate"},{id:"invalid",Name:"Invalid"},...Array.from({length:22},(_,i)=>({id:"tmdb:movie:"+(100+i),Name:"Other"}))];
 assert.equal(relatedTitles(raw,"tmdb:movie:7",adult).length,12);
 assert.equal(relatedTitles(raw,"tmdb:movie:7",adult)[0].id,"tmdb:movie:8");
 assert.equal(relatedTitles(raw,"tmdb:movie:7",{...adult,system_kind:"kids"}).length,0);
 assert.equal(relatedTitles(raw,"tmdb:movie:7",{...adult,max_age:12}).length,0);
});
test("About/version and profile routing use packaged metadata; diagnostics stay under About",()=>{
 const ui=readFileSync(new URL("../src/TVAccount.tsx",import.meta.url),"utf8"),app=readFileSync(new URL("../App.tsx",import.meta.url),"utf8");
 assert.match(ui,/require\("\.\.\/app\.json"\)\.expo/);
 assert.match(ui,/info\.version.*info\.android\.versionCode/);
 assert.match(ui,/About Movirune/);
 assert.match(app,/page==="about".*<TVAbout/);
 assert.match(app,/if\(page==="about"\|\|page==="devices"\|\|page==="handoff"\)\{setPage\("account"\)/);
 assert.match(app,/page==="devices".*<TVDevices/);
 assert.match(app,/onRelated=\{openRelated\} onBack=\{leaveDetail\}/);
});
