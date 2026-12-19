import test from "node:test";
import assert from "node:assert/strict";
import { addonSourceId, addonSupports, parseAddonSourceId, validPublicManifestUrl, validateManifest } from "../apps/desktop/src/addonTransport.ts";

test("Stremio manifest compatibility, unknown optional resources and config mapping", () => {
  const manifest = validateManifest({
    id: "org.example.stremio",
    version: "2.1.0",
    name: "Stremio Compatible",
    description: "test",
    types: ["movie", "series", "tv"],
    idPrefixes: ["tt"],
    resources: ["catalog", "meta", "subtitles", "addon_catalog", { name: "stream", types: ["movie"], idPrefixes: ["tt"] }, "optional_x"],
    catalogs: [{ type: "movie", id: "top", name: "Top", extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }] }],
    addonCatalogs: [{ type: "all", id: "official", name: "Official" }],
    config: [{ key: "token", type: "password", title: "Token" }, { key: "mode", type: "enum", title: "Mode", options: ["a", "b"] }],
    behaviorHints: { configurationRequired: false },
  });
  assert.deepEqual(manifest.unsupportedResources, ["optional_x"]);
  assert.ok(manifest.resources.includes("addon_catalog"));
  assert.equal(manifest.resourceSpecs?.length, 6);
  assert.equal(manifest.idPrefixes?.[0], "tt");
  assert.equal(manifest.addonCatalogs?.[0].id, "official");
  assert.equal(manifest.catalogs?.[0].extra?.[0].name, "search");
  assert.equal(manifest.configSchema?.[0].type, "secret");
  assert.equal(manifest.configSchema?.[1].type, "select");
  assert.equal(manifest.needsConfig, false);
  assert.equal(addonSupports(manifest, "stream", "movie", "tt123"), true);
  assert.equal(addonSupports(manifest, "stream", "series", "tt123"), false);
  assert.equal(addonSupports(manifest, "optional_x"), true);
  assert.equal(validPublicManifestUrl("https://catalog.example/configured/path/manifest.json"), true);
  assert.equal(validPublicManifestUrl("https://127.0.0.1/manifest.json"), false);
  assert.equal(validPublicManifestUrl("http://catalog.example/manifest.json"), false);
  const id = addonSourceId("org.example:stremio", "series", "tt123:1:2");
  assert.deepEqual(parseAddonSourceId(id), { manifestId: "org.example:stremio", type: "series", originalId: "tt123:1:2" });
});
