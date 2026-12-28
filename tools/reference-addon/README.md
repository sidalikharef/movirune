# Movirune reference add-on

Standalone Stremio-compatible development provider for validating manifest review, configuration, catalogues, search, pagination, metadata, episodes, subtitles, add-on catalogue discovery and HTTPS playback source resolution. **Test catalogue data is deliberately synthetic/controlled and is not bundled into production builds. Never deploy this provider to the Movirune production account server.**

## Run

```bash
node tools/reference-addon/server.mjs --port 8787
# HTTP for local protocol unit tests:
node tools/reference-addon/test.mjs
```

Native Movirune enforces public HTTPS and rejects loopback/private destinations. For native packaged acceptance, serve this process on an authorized public HTTPS host or through a tunnel with its own valid certificate, for example:

```bash
node tools/reference-addon/server.mjs --port 8787 \
  --cert /path/to/fullchain.pem --key /path/to/privkey.pem \
  --public-origin https://reference.example.test
```

Then install `https://reference.example.test/manifest.json` in Add-ons. The manifest exposes:
- movie and series catalogues with `search` and `skip` extras;
- pagination (20 items per page) and title search;
- series metadata with seasons/episodes;
- HTTPS progressive playback sources using the openly licensed Big Buck Bunny and Sintel test videos;
- one intentionally unsupported HLS example source for transport diagnostics;
- an HTTPS subtitle fixture (subtitle discovery is implemented; remote subtitle injection into the native player remains tracked in the release checklist);
- `addon_catalog` linked add-on discovery;
- optional `display_label` text and `token` password configuration fields. Configured fields are appended as query parameters on provider resource requests by Movirune's declarative contract; secrets are stored in the OS credential service and never appear in logs or diagnostics.

The server logs only method and pathname—not query strings—so credentials never enter logs.
