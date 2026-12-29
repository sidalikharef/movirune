import {commands, fetchDownloads, labels, releasesPage, type ReleaseCatalog, type Slot} from "./live-releases";
const link = (href: string, label: string, className?: string) => {
  const a = document.createElement("a"); a.href = href; a.textContent = label;
  if (className) a.className = className;
  return a;
};
function applyCatalog(result: ReleaseCatalog) {
  const catalog = result.downloads;
  for (const element of document.querySelectorAll<HTMLElement>("[data-release-slot]")) {
    const slot = element.dataset.releaseSlot as Slot, asset = catalog[slot];
    if (element.dataset.releaseCompact !== undefined) {
      element.replaceChildren(asset ? link(asset.url, `${labels[slot].replace("Download ", "")} (${asset.tag}) ↓`) : link(releasesPage, `${labels[slot].replace("Download ", "")} — check releases ↗`));
      continue;
    }
    if (!asset) {
      const note = document.createElement("span"); note.className = "asset-pending"; note.append("No matching published package with checksums · ", link(releasesPage, "GitHub Releases ↗")); element.replaceChildren(note); continue;
    }
    const button = link(asset.url, `${labels[slot]} · ${asset.tag} ↓`, slot === "exe" || slot === "rpm" ? "button primary" : "button");
    const note = document.createElement("p"); note.className = "live-asset-meta";
    note.append(asset.prerelease ? "Prerelease · " : "Published release · ", "signing not verified here · ", link(asset.checksumsUrl, "SHA256SUMS"), " · ", link(asset.releaseUrl, "Release notes ↗"));
    element.replaceChildren(button, note);
  }
  for (const code of document.querySelectorAll<HTMLElement>("[data-release-command]")) {
    const command = commands[code.dataset.releaseCommand ?? ""]; if (!command) continue;
    const asset = catalog[command.slot]; code.textContent = asset ? command.render(asset.filename) : "No matching package — see GitHub Releases.";
  }
  for (const element of document.querySelectorAll<HTMLElement>("[data-release-fallback-only]")) element.hidden = true;
  for (const element of document.querySelectorAll<HTMLElement>("[data-release-live-only]")) element.hidden = false;
  for (const element of document.querySelectorAll<HTMLElement>("[data-release-status]")) element.textContent = Object.keys(catalog).length ? "Live GitHub catalog · newest matching packages; verify each release before installing." : "No matching published desktop packages with checksums. See GitHub Releases.";
  for (const element of document.querySelectorAll<HTMLElement>("[data-release-history]")) {
    if (!result.releases.length) { element.replaceChildren(link(releasesPage, "Browse releases ↗")); continue; }
    const fragment = document.createDocumentFragment();
    for (const release of result.releases) {
      const details = document.createElement("details"); details.className = "live-release-entry";
      const summary = document.createElement("summary"); summary.textContent = `${release.tag} · ${release.title === release.tag ? "Release notes" : release.title} · ${release.date}${release.prerelease ? " · Prerelease" : ""}`;
      const notes = document.createElement("p"); notes.className = "live-release-notes"; notes.textContent = release.body || "No notes supplied. See the official release page.";
      const foot = document.createElement("p"); foot.append(release.truncated ? "Notes shortened here · " : "", link(release.url, "Full official release notes ↗"));
      details.append(summary, notes, foot); fragment.append(details);
    }
    fragment.append(link(releasesPage, "All GitHub releases ↗")); element.replaceChildren(fragment);
  }
}
export async function hydrateReleaseDownloads() {
  if (!document.querySelector("[data-release-status]")) return;
  try { applyCatalog(await fetchDownloads()); }
  catch { for (const element of document.querySelectorAll<HTMLElement>("[data-release-status]")) element.textContent = "Live catalog unavailable. Showing the saved release snapshot; check GitHub Releases for newer packages."; }
}
