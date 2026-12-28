import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
const root = "apps/desktop/dist";
assert.ok(existsSync(join(root, "index.html")), "production desktop build is missing");
const files = readdirSync(root, { recursive: true })
  .map((f) => join(root, f))
  .filter((p) => statSync(p).isFile());
const textFiles = files.filter((p) => /\.(js|css|html|json)$/.test(p));
const combined = textFiles.map((p) => readFileSync(p, "utf8")).join("\n");
const forbidden = [
  "Last Orbit",
  "Sunward",
  "Red Signal",
  "Underleaf",
  "Far Light",
  "After Hours",
  "June Express",
  "White Line",
  "Fictional demo",
  "Offline demo",
  "fictional catalogue",
];
for (const value of forbidden) {
  assert.ok(!combined.includes(value), "production build still contains fictional content: " + value);
}
assert.ok(!files.some((p) => p.includes("/demo/")), "production build still ships demo artwork");
assert.ok(combined.includes("movirune-server.sidalikharef.cc") || combined.includes("account_origin"), "production build lacks live account integration hooks");
console.log("Production build contains no fictional catalogue content");
