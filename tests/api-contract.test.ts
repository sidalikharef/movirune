import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const manifest = JSON.parse(readFileSync("contracts/api-routes.json", "utf8")) as Array<{ method: string; path: string; native: boolean; nativeExample: string }>;
const key = (method: string, path: string) => method + " " + path;
const manifestKeys = new Set(manifest.map((route) => key(route.method, route.path)));

function goRoutes() {
  const source = readFileSync("apps/api/internal/httpapi/api.go", "utf8");
  const routes = new Set<string>();
  for (const match of source.matchAll(/route\("(GET|POST|PUT|DELETE|PATCH) (\/[^" ]+)"/g)) routes.add(key(match[1], match[2]));
  for (const method of ["GET", "PUT", "DELETE"]) routes.add(key(method, "/v1/profiles/{profile}/addons/tvmaze"));
  for (const method of ["GET", "POST"]) routes.add(key(method, "/device"));
  return routes;
}

function openApiRoutes() {
  const source = readFileSync("apps/api/openapi.yaml", "utf8").split("\n");
  const routes = new Set<string>();
  let path = "";
  for (const line of source) {
    const p = /^  (\/[^:]+):\s*$/.exec(line);
    if (p) { path = p[1]; continue; }
    const m = /^    (get|post|put|delete|patch):/.exec(line);
    if (path && m) routes.add(key(m[1].toUpperCase(), path));
  }
  return routes;
}

function assertSameSets(actual: Set<string>, expected: Set<string>, label: string) {
  const missing = [...expected].filter((item) => !actual.has(item)).sort();
  const extra = [...actual].filter((item) => !expected.has(item)).sort();
  assert.deepEqual(missing, [], label + " is missing routes");
  assert.deepEqual(extra, [], label + " has undocumented routes");
}

test("Go routes, OpenAPI operations and the shared contract manifest stay in sync", () => {
  const go = goRoutes();
  const openapi = openApiRoutes();
  assertSameSets(go, openapi, "OpenAPI");
  assertSameSets(go, manifestKeys, "contracts/api-routes.json");
  assert.equal(manifest.length, manifestKeys.size, "manifest has duplicate routes");
  for (const route of manifest) {
    assert.equal(typeof route.native, "boolean", route.path + " native flag");
    assert.equal(typeof route.nativeExample, "string", route.path + " native example");
    assert.ok(route.nativeExample.length > 0 && !route.nativeExample.startsWith("/"), route.path + " native example is relative");
  }
});

test("Android and Android TV API path literals stay inside the documented contract", () => {
  for (const file of ["clients/android/src/api.ts", "clients/android-tv/src/shared/api.ts"]) {
    const source = readFileSync(file, "utf8");
    const fragments = [...source.matchAll(/"(\/[A-Za-z][A-Za-z0-9/_{}-]*)"/g)].map((match) => match[1]);
    assert.ok(fragments.length > 0, file + " contains API paths");
    for (const fragment of fragments) {
      assert.ok(manifest.some((route) => route.path.includes(fragment)), file + " references undocumented path fragment " + fragment);
    }
  }
});

test("desktop TypeScript API client path literals stay inside the documented contract", () => {
  const source = readFileSync("packages/api-client/accounts.ts", "utf8");
  const fragments = [...source.matchAll(/"(\/[A-Za-z][A-Za-z0-9/_{}-]*)"/g)].map((match) => match[1]);
  for (const fragment of fragments) {
    assert.ok(manifest.some((route) => route.path.includes(fragment)), "packages/api-client/accounts.ts references undocumented path fragment " + fragment);
  }
});
