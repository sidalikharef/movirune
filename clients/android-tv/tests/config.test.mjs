/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(file)=>JSON.parse(readFileSync(new URL("../"+file,import.meta.url),"utf8"));
const pkg=read("package.json"),lock=read("package-lock.json"),config=read("app.json").expo;
assert.equal(pkg.dependencies["react-native"],"npm:react-native-tvos@0.88.2-0");
assert.equal(lock.packages["node_modules/react-native"].version,"0.88.2-0");
assert.equal(config.android.package,"cc.sidalikharef.movirune.tv");
assert.deepEqual(config.platforms,["android"]);
assert.equal(config.android.allowBackup,false);
assert.ok(config.android.blockedPermissions.includes("android.permission.RECORD_AUDIO"));
assert.ok(config.android.blockedPermissions.includes("android.permission.CAMERA"));
const plugin=config.plugins.find(x=>Array.isArray(x)&&x[0]==="@react-native-tvos/config-tv");
assert.equal(plugin[1].isTV,true);
assert.equal(plugin[1].androidTVBanner,"./assets/tv-banner.png");
const banner=readFileSync(new URL("../assets/tv-banner.png",import.meta.url));assert.equal(banner.readUInt32BE(16),320);assert.equal(banner.readUInt32BE(20),180);
assert.ok(!config.extra?.eas);
console.log("12 Android TV dependency, privacy and launcher config checks passed");
