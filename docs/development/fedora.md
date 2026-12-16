# Fedora development

Use stable Rust with rustfmt and Clippy, Node 22.24+ and pnpm 10.33.0.
Install native prerequisites with `sudo dnf install gcc gcc-c++ make pkgconf-pkg-config webkit2gtk4.1-devel gtk3-devel openssl-devel librsvg2-devel`.
Install a trusted FFmpeg distribution with ffprobe for integration tests.

From the repository root run `pnpm install --frozen-lockfile`, then `pnpm --filter @movirune/desktop tauri dev`.
For an embedded frontend run `pnpm build` and `cargo run -p movirune-desktop --features custom-protocol`.
On Fedora 45 under XWayland a blank window with GBM buffer errors cleared with
`WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11 target/debug/movirune-desktop`.
No libmpv installation is required.

Run the opt-in test with `MOVIRUNE_TEST_MP4=/path/to/authorized-h264.mp4 cargo test -p movirune-media local_mp4 -- --ignored`.
