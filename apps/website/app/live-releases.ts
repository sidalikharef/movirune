// Only public, published releases and uploaded installer assets from the official
// repository may become install links. No GitHub credentials or release HTML.
export const releasesPage = "https://github.com/sidalikharef/movirune/releases";
export const releasesApi = "https://api.github.com/repos/sidalikharef/movirune/releases?per_page=100";
export const slots = ["exe", "msi", "rpm", "deb", "appimage", "arch", "android", "android-tv"] as const;
export type Slot = typeof slots[number];
export const labels: Record<Slot, string> = { exe: "Download Windows EXE", msi: "Download Windows MSI", rpm: "Download Fedora RPM", deb: "Download DEB", appimage: "Download AppImage", arch: "Download Arch package", android: "Download Android APK", "android-tv": "Download Android TV APK" };
export interface Download { slot: Slot; tag: string; prerelease: boolean; filename: string; url: string; releaseUrl: string; checksumsUrl: string; }
export type Catalog = Partial<Record<Slot, Download>>;
export interface ReleaseNotes { tag: string; title: string; date: string; prerelease: boolean; url: string; body: string; truncated: boolean; }
export interface ReleaseCatalog { downloads: Catalog; releases: ReleaseNotes[]; }
interface Version { numbers: number[]; pre: string[]; }
const versionPattern = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*))?$/;
function version(tag: string): Version | null {
  const match = versionPattern.exec(tag);
  return match ? { numbers: match.slice(1, 4).map(Number), pre: match[4]?.split(".") ?? [] } : null;
}
function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i];
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length);
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i]; if (x === y) continue;
    if (x === undefined) return -1; if (y === undefined) return 1;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) { const xx = BigInt(x), yy = BigInt(y); if (xx !== yy) return xx > yy ? 1 : -1; continue; }
    if (xn !== yn) return xn ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exactUrl(value: unknown, expected: string): value is string { return typeof value === "string" && value === expected; }
function packageSlot(name: string, releaseVersion: Version): Slot | null {
  // Keep supported architectures explicit, and filenames safe for quoted shell
  // instructions. Sidecars, installers for other architectures and arbitrary
  // files never qualify. Actual workflow package names use these conventions.
  if (!/^movirune[-_][A-Za-z0-9._-]{1,150}$/i.test(name)) return null;
  // Public APK names must match the release version exactly, with a distinct TV identity.
  const apkVersion = releaseVersion.numbers.join(".");
  if (name === `Movirune-${apkVersion}-android.apk`) return "android";
  if (name === `Movirune-${apkVersion}-android-tv.apk`) return "android-tv";
  if (/[-_]x64(?:-setup)\.exe$/i.test(name)) return "exe";
  if (/[-_]x64(?:_[A-Za-z]{2}-[A-Za-z]{2})?\.msi$/i.test(name)) return "msi";
  if (/\.x86_64\.rpm$/i.test(name)) return "rpm";
  if (/[-_]amd64\.deb$/i.test(name)) return "deb";
  if (/[-_](?:amd64|x86_64)\.AppImage$/i.test(name)) return "appimage";
  if (/-x86_64\.pkg\.tar\.(?:zst|xz)$/i.test(name)) return "arch";
  return null;
}
function validatedAsset(value: unknown, tag: string): {filename: string; url: string} | null {
  const asset = record(value);
  if (!asset || typeof asset.name !== "string" || !/^[A-Za-z0-9._-]{1,180}$/.test(asset.name) || asset.state !== "uploaded" || typeof asset.size !== "number" || !Number.isSafeInteger(asset.size) || asset.size <= 0) return null;
  const url = `${releasesPage}/download/${tag}/${asset.name}`;
  return exactUrl(asset.browser_download_url, url) ? {filename: asset.name, url} : null;
}
/** Select newest matching semver release separately for each installer format.
 * Always link a checksum from that same release; no guessed links. A release
 * marked non-prerelease is not evidence of a valid code signature. */
export function selectReleaseCatalog(payload: unknown): ReleaseCatalog {
  if (!Array.isArray(payload) || payload.length > 100) throw Error("Invalid release catalog");
  const found: {release: Record<string, unknown>; tag: string; version: Version; published: number}[] = [];
  for (const item of payload) {
    const release = record(item);
    if (!release || release.draft !== false || typeof release.prerelease !== "boolean" || typeof release.tag_name !== "string" || typeof release.published_at !== "string" || !Array.isArray(release.assets) || release.assets.length > 200) continue;
    const tag = release.tag_name, parsed = version(tag), published = Date.parse(release.published_at);
    if (!parsed || !Number.isFinite(published) || !exactUrl(release.html_url, `${releasesPage}/tag/${tag}`)) continue;
    found.push({release, tag, version: parsed, published});
  }
  found.sort((a, b) => compare(b.version, a.version) || b.published - a.published);
  const catalog: Catalog = {};
  for (const {release, tag, version: releaseVersion} of found) {
    const assets = (release.assets as unknown[]).map(asset => validatedAsset(asset, tag)).filter(asset => asset !== null);
    const checksums = assets.find(asset => asset.filename === "SHA256SUMS");
    if (!checksums) continue;
    for (const asset of assets) {
      const slot = packageSlot(asset.filename, releaseVersion); if (!slot || catalog[slot]) continue;
      catalog[slot] = {slot, tag, prerelease: Boolean(release.prerelease || version(tag)?.pre.length), filename: asset.filename, url: asset.url, releaseUrl: `${releasesPage}/tag/${tag}`, checksumsUrl: checksums.url};
    }
  }
  const clean = (value: string) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim();
  const releases = found.slice(0, 20).map(({release, tag, published}): ReleaseNotes => {
    const body = typeof release.body === "string" ? clean(release.body) : "";
    return { tag, title: typeof release.name === "string" && clean(release.name) ? clean(release.name).slice(0, 140) : tag, date: new Date(published).toISOString().slice(0,10), prerelease: Boolean(release.prerelease || version(tag)?.pre.length), url: `${releasesPage}/tag/${tag}`, body: body.slice(0, 3000), truncated: body.length > 3000 };
  });
  return { downloads: catalog, releases };
}
export function selectDownloads(payload: unknown): Catalog { return selectReleaseCatalog(payload).downloads; }
export async function fetchDownloads(fetcher: typeof fetch = fetch): Promise<ReleaseCatalog> {
  const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), 6500);
  try {
    const response = await fetcher(releasesApi, {signal: abort.signal, credentials: "omit", redirect: "error", headers: {Accept: "application/vnd.github+json"}});
    if (!response.ok) throw Error("Release catalog unavailable");
    return selectReleaseCatalog(await response.json());
  } finally { clearTimeout(timer); }
}
export const commands: Record<string, {slot: Slot; render: (filename: string) => string}> = {
  "exe-hash": {slot: "exe", render: f => `Get-FileHash -Algorithm SHA256 "${f}"`},
  "msi-hash": {slot: "msi", render: f => `Get-FileHash -Algorithm SHA256 "${f}"`},
  "msi-install": {slot: "msi", render: f => `msiexec /i "${f}"`},
  "rpm-hash": {slot: "rpm", render: f => `cd ~/Downloads\nsha256sum "${f}"`},
  "rpm-install": {slot: "rpm", render: f => `sudo dnf install "./${f}"`},
  "deb-install": {slot: "deb", render: f => `sudo apt install "./${f}"`},
  "appimage-install": {slot: "appimage", render: f => `chmod +x "${f}"\n"./${f}"`},
  "arch-install": {slot: "arch", render: f => `sudo pacman -U "./${f}"`},
};
