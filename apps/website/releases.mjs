// Explicit maintainer command. Never publish unreviewed assets into the site.
const response = await fetch(
  "https://api.github.com/repos/sidalikharef/movirune/releases/latest",
);
if (response.status === 404) console.log("No public release");
else {
  if (!response.ok) throw Error("Release lookup failed: " + response.status);
  const release = await response.json();
  for (const { name, digest, browser_download_url } of release.assets)
    console.log({
      name,
      digest,
      url: browser_download_url,
      verification: /\.(asc|sig|sha256)$|checksums/i.test(name),
    });
}
