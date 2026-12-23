# Lightweight client measurements

Fedora 45, Intel i7-6700K, 31 GiB RAM. Single local observations comparing develop 7008ed5 with the lightweight client branch. Timings are indicative and include scheduling noise. Use the new measurement scripts in both checkouts. All sizes in bytes, before → after.

| Build | Output | All JS | CSS | Initial JS gzip | Chromium JS heap |
|---|---:|---:|---:|---:|---:|
| Desktop | 781850 → 669166 | 154163 → 41332 | 6502 → 6649 | 51116 → 16523 | 2867980 → 2387676 |
| TV | 368262 → 115607 | 364137 → 111482 | 2553 → 2553 | 47379 → 9631 | 2720112 → 2215368 |
| Site | 1714535 → 206263 | 928015 → 0 | 8208 → 8350 | 134876 → 0 | 3710152 → 1964620 |

Run pnpm install --frozen-lockfile, pnpm build, pnpm exec playwright install chromium and node scripts/measure.mjs. Headless Chromium loads local artifacts via interception at 1280×800. Sum gzip level 9 per loaded script. Initial raw JS was 154163 → 41332, 145594 → 23828 and 453435 → 0 respectively. The legacy TV scripts separately fell from 75520 to 34179 gzip. All fit the 200/100/50 KB desktop/TV/site targets. The largest Next homepage chunks were 245017 and 204652 bytes. React DOM production alone was 131685 bytes on disk vs 11693 for the Preact core module before hooks and compat. A compat-only trial measured 12827 desktop and 9264 TV gzip before adding account and resume functionality.

Home ready (heading, hero decode when present and two frames) took 424 → 240 ms desktop, 136 → 88 ms TV, 492 → 96 ms site. CDP used heap was sampled after 500 ms. For 20 alternating transitions, p95 to two frames with destination verification took 50.2 → 33.4 ms desktop and 36 → 33.7 ms TV. The 100 ms TV goal still needs physical hardware validation.

## Native launch

Run cargo build --locked -p movirune-desktop --features custom-protocol then python3 scripts/measure-desktop.py with psutil, PyGObject and AT-SPI in a graphical session. XWayland and the Fedora WebKit DMABUF workaround were active. New process to accessible View details took 1572 → 951 ms against a 2 s goal. OS disk caches were not flushed. Debug executable size rose from 22017800 to 24083464. Four seconds after startup, five seconds of idle CPU summed to 34 → 1.2 percent of a core. Repeat over longer windows before attributing that difference to code.

The three-process tree used 389050368 → 380727296 RSS and 222346240 → 195952640 PSS. RSS double counts shared pages. Both miss 150 MB. Profile WebKit, decoded backdrops and graphics buffers in release mode before cutting functionality. See [Home](screenshots/lightweight.png) and [Diagnostics](screenshots/diagnostics.png).

## Optional API

Use the [local Compose instructions](development/api.md) and a disposable database. Inspect the built image with docker image inspect and sample docker top with -eo pid,rss,comm three seconds after API restart. Run python3 scripts/api-latency.py from root with no other clients. Go 1.27.5 and PostgreSQL 17, one CPU per container. Docker reported 16634161 bytes for the API image, below 30 MB. Startup idle RSS was 11300 KiB. After registration and the workload it was 47020 KiB and later 47164 KiB, above the 40 MB target. A mixed browser authentication run reached 79912 KiB. Profile retained Go heap after Argon2id before tuning GC. Keep password cost and concurrency limits intact.

One loopback HTTP connection, 20 warmups then 200 sequential requests equally split between current account, profiles, history and a progress write. Registration and profile creation excluded. Median 1.78 ms, p95 8.01 ms against 100 ms. A concurrent browser run saw 11.8 ms p95. These results do not estimate WAN, concurrent capacity or password hashing latency.

## Profile discovery and Linux MP4 adapter

Same setup and commands as above, comparing a06c8df with the profile discovery branch. Initial desktop JS 41332 → 45113 bytes, gzip 16523 → 17728 and CSS 6649 → 6771. Chromium heap 2387676 → 2410412 bytes and navigation p95 33.4 → 33.4 ms. Website JS remains zero and TV initial gzip remains 9631 bytes. The new network client runs on demand. The Linux adapter uses the existing lockfile's libc crate (MIT or Apache-2.0) for nonblocking, no-follow opens. System mpv and Zenity are optional and launched only on request.

One debug launch measured 951 → 938 ms, three-process idle CPU 1.2 → 1.6 percent of one core, RSS 380727296 → 381325312 and PSS 195952640 → 203267072 bytes. The memory target remains unmet. This idle sample excludes the external player. Measure active decoding and GPU use separately on target hardware.

## Browser profile controls and rapid TV navigation

Same host and scripts, comparing 3228b89 to the profile controls branch. Desktop initial JS 45113 → 48058 bytes, gzip 17728 → 18443, CSS 6771 → 6852. TV initial JS 23828 → 23910, gzip 9631 → 9647, CSS unchanged at 2553. TV nav p95 33.4 → 35.7 ms. The rapid-key regression test checks the exact focus sequence and actual MP4 resume seek.

The three-process debug sample changed from 938 to 1329 ms startup, CPU 1.6 to 11.8 percent, RSS 381325312 to 380305408 and PSS 203267072 to 195016704 bytes. A repeat yielded 2532 ms, 9.2 percent CPU, RSS 388231168 and PSS 202184704. The repeat misses the startup goal. Investigate launch variability and idle CPU with longer release-mode traces before claiming any native improvement. No new client dependencies.

## Cinematic shelves and opt-in discovery

On the same Fedora host the pre-refinement initial JS was 48058 bytes, 18443 gzip. With poster changes it measured 48075 and 18450. Lazy account, provider and discovery screens brought the final initial JS to 42918 and 17182. CSS across desktop assets changed from 6852 to 7968 then 8792 bytes. The TV stayed at 9647 gzip and the site at zero. Desktop navigation p95 was 91.2 ms and TV 46 ms under concurrent build load. Repeat in isolation before drawing conclusions from the earlier 36.2 and 35.7 ms baselines.

Run cargo build --release --locked -p movirune-desktop --features custom-protocol and MOVIRUNE_BIN=target/release/movirune-desktop python3 scripts/measure-desktop.py. Debug before this work measured 1329 ms, 11.8 percent CPU, 380305408 RSS and 195016704 PSS. The discovery debug sample was 2117 ms, 9.8 percent, 389922816 RSS and 226404352 PSS.

The first release build during UI work measured 1461 ms, 25.2 percent, 379473920 RSS and 217110528 PSS. The release build with discovery measured 1220 ms, 64 percent, 508911616 RSS and 290408448 PSS, then 1200 ms, 24 percent, 381235200 RSS and 217760768 PSS on repeat. A separate accessibility probe encountered a stale document during startup and was retried. The script now retries transient node failures within its existing deadline. The repeat split was 171 MB for the shell, 54 MB for WebKit networking and 156 MB for WebKit content. Memory remains over budget even in release builds. Image decoding and graphics allocations are not individually attributed by these measurements.

Community catalogue increment, same Fedora host and production Chromium workload (`node scripts/measure.mjs`). Desktop initial gzip went from 17,182 to 17,195 bytes with 8,792 CSS bytes. Add-ons load on demand. Navigation p95 was 51.2 ms on desktop and 41 ms on TV. The marketing page still shipped zero JS.

Library playback controls and diagnostics now load on demand. On the same Fedora host, after the browser cache cleanup change and before combining community catalogues, initial desktop JS fell from 17,271 bytes gzip to 16,712 (41,967 raw), CSS 8,792 bytes. Chromium navigation p95 was 45.6 ms. Using the same X11 accessibility probe, debug Home took 1,117 ms with 380.3 MB RSS and 227.9 MB PSS. The optimized build took 867 ms with 375.7 MB RSS and 231.5 MB PSS. Both sampled 1.6% idle CPU. These are individual launches with warm filesystem caches, not guaranteed cold starts. The release WebKit network and content processes alone accounted for 205 MB RSS. The 150 MB tree target remains missed. Measure decoded image lifetimes and WebKit cache retention before changing frameworks.

### Native player alpha

Fedora 45, i7-6700K, GTX 1660 SUPER driver 620.73.04, WebKitGTK 2.54.3, mpv 0.41.0. After `pnpm build`, `node scripts/measure.mjs` measured desktop initial gzip 17,296 → 17,313 bytes, total JS 72,681 → 75,429 and CSS 11,362 → 13,174. Navigation p95 after was 33.5 ms. A baseline run during compilation took 108.8 ms and stopped after desktop because TV output was missing. No speedup claim.

Build with `cargo build --locked --release -p movirune-desktop --features custom-protocol`. Two warm `MOVIRUNE_BIN=target/release/movirune-desktop xvfb-run -a python3 scripts/measure-desktop.py` runs with isolated XDG data gave 738/692 ms, 1.8/1.6% idle CPU, 376.9/376.7 MB RSS and 226.4/224.2 MB PSS. The second tree consisted of desktop 173.8/100.7, network 53.9/20.0 and content 149.0/103.6 MB RSS/PSS. Before, on XWayland under build load, one sample was 1,034 ms, 62%, 383.4/229.8 MB. Discarded a second sample after early exit. No controlled cold cache or comparable memory reduction established. Target 150 MB remains missed.

Using the generated tracks.mkv in an isolated 1100×720 Xvfb session, sample the mpv child with psutil memory_full_info and cpu_percent(1) eight seconds after starting. Software EGL had visible artifacts and sampled 157.7% CPU and 409/268 MB RSS/PSS. X11 output rendered correctly and sampled 11–15% and 298/183–184 MB on two resumes. These are child-only snapshots, not physical GPU benchmarks. [Native capture](screenshots/native-x11.png).

## Fedora desktop alpha, 18 December 2026

Fedora 45 x86-64, i7-6700K, GTX 1660 SUPER, driver 620.73.04, mpv 0.41 and WebKitGTK 2.54.3. Release builds with custom-protocol. Xvfb, GDK X11 and WebKit DMA-BUF rendering disabled for this measurement only. DRI3 unavailable. No inference about NVIDIA decode, 4K, Wayland, audio or visible frame pacing.

| Measurement | Account branch d3e2b37 | Progressive RPM d05a8a8 |
| --- | --- | --- |
| Entry JS / gzip, bytes | 45,830 / 17,848 | 45,739 / 17,808 |
| CSS bytes | 13,174 | 13,174 |
| Chromium navigation p95, one run in ms | 70.9 | 44.2 |
| Startup median ms (range) | 1204 (1056–1703) | 943 (868–1019) |
| Idle CPU % of one core | 1.2 (1–1.6) | 1.4 (1.4–1.4) |
| Idle RSS MB | 378.2 (377.9–378.6) | 378.5 (378.3–378.6) |
| Idle PSS MB | 181.4 (180.7–181.4) | 182.3 (182–183) |

Three sequential desktop launches per column on a shared host, with no OS cache flush. The earlier run overlapped checks. The second executable was stripped by RPM packaging. Treat timing changes as observations only. At the final idle sample, desktop PSS was 65.6 MB, WebKit networking 17.5 MB and WebKit content 99.2 MB. The idle 150 MB and 1% targets are missed. Measure an empty WebView alongside Home on physical hardware before attributing this to artwork. The progressive executable was 22,416,376 bytes, RPM 5,952,580 bytes. Total desktop JS 81,362 bytes. TV initial gzip 9,647 bytes, browser navigation p95 36.2 ms. Website client JS zero.

For each revision run `pnpm build && node scripts/measure.mjs`. Use a disposable account with the accessibility bus, Xvfb and python3-psutil. Set MOVIRUNE_BIN to the release or extracted RPM executable. Home timing ends at the accessible View details action. Each process-tree sample uses a five-second CPU interval.

```sh
for i in 1 2 3; do xvfb-run -a python3 scripts/measure-desktop.py; done
fixture=$(mktemp -d)
sed 's/640x360/1920x1080/' scripts/native-fixture.sh | bash -s "$fixture"
for i in 1 2 3; do
  xvfb-run -a python3 scripts/measure-playback.py "$fixture/tracks.mkv"
done
```

Three 1080p24 H.264 runs used an isolated guest index, embedded X11 surface and the actual Play file and Stop actions. Video was scaled to the window. Median RSS/PSS in decimal MB was 704.0/351.7 during playback (703.4–705.9/350.3–352.4), then 388.2/189.5 on Library (381.1–388.5/185.4–189.9). CPU 19.8% (19.2–20.4), then 4.2% (3.2–4.2). No mpv child remained. Compare Library with Library on a longer soak before drawing leak conclusions.

On the disposable Compose API only, `sed s/18181/19187/ scripts/api-latency.py | python3` with 35 seconds between three runs produced median p50 8.0 ms (7.8–8.9), p95 20.1 ms (15.6–20.2). Each used 20 warmups then 200 serial requests. An earlier burst alongside acceptance hit HTTP 429, so run the benchmark separately. No production throughput claim.

## Cinematic experience V2, 18 December 2026

Baseline `origin/develop` (`93ad889`) versus `feat/cinematic-experience-v2`. Production desktop output measured in headless Chromium at 1280×800, three runs per column. Full desktop bundle on Home plus navigation between Home and Discover. Browser-only; no native PSS claim.

| Metric | Baseline median | V2 median |
|---|---:|---:|
| Initial JS gzip, bytes | 17,835 | 20,898 |
| Initial CSS gzip, bytes | 3,197 | 5,744 |
| All desktop JS, bytes | 82,332 | 109,961 |
| Home ready, ms | 276 (253–282) | 307 (270–369) |
| Navigation p95, ms | 39.1 (35.1–39.2) | 52.3 (34.1–58.8) |
| CDP used JS heap, bytes | 2,405,500 | 2,481,320 |

The measurement pass caught a software-rendered full-page radial-gradient regression (170–250 ms stalls on repeat Discover transitions); replacing it with a solid near-black surface restored navigation to tens of milliseconds. Library status polling was also bounded to active playback sessions instead of looping native IPC while idle. Native startup/PSS still requires a disposable X11 or physical Wayland environment. See [the V2 checkpoint](development/cinematic-v2.md).
