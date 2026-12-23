import { copyFileSync, mkdirSync } from "node:fs";
for (const guide of [
  "development/fedora",
  "development/windows",
  "platforms/vidaa",
  "architecture/overview",
  "architecture/playback",
  "security/threat-model",
]) {
  mkdirSync("public/guides/" + guide.split("/")[0], { recursive: true });
  copyFileSync("../../docs/" + guide + ".md", "public/guides/" + guide + ".md");
}
for (const file of [
  "monogram.svg",
  "light.png",
  "dark.png",
  "og.png",
  "favicon.ico",
])
  copyFileSync("../../assets/branding/" + file, "public/" + file);
