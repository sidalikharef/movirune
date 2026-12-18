#!/usr/bin/env bash
# Local Fedora test package only. No installation, signing or publishing.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(cargo metadata --locked --no-deps --format-version=1 | python3 -c 'import json,sys;print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"]=="movirune-desktop"))')
pnpm --filter @movirune/desktop build
cargo build --locked --release -p movirune-desktop --features custom-protocol
top=$(mktemp -d)
trap 'rm -rf "$top"' EXIT
mkdir -p "$top"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
cp target/release/movirune-desktop "$top/SOURCES/"
cp assets/branding/icon-256.png LICENSE "$top/SOURCES/"
cat > "$top/SOURCES/org.movirune.desktop.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Movirune
Comment=Browse and play personal media
Exec=movirune-desktop
Icon=org.movirune.desktop
Terminal=false
Categories=AudioVideo;Video;Player;
StartupWMClass=movirune-desktop
DESKTOP
cat > "$top/SPECS/movirune.spec" <<'SPEC'
Name: movirune
Version: %{app_version}
Release: 0.alpha.%{revision}%{?dist}
Summary: Movirune desktop development build
License: GPL-3.0-or-later
URL: https://github.com/sidalikharef/movirune
Requires: mpv, zenity, webkit2gtk4.1, /usr/bin/ffprobe, /usr/bin/secret-tool, /usr/bin/timeout
%global debug_package %{nil}
%description
Unsigned local test build of Movirune. Media playback uses system packages.
%install
install -Dm755 %{_sourcedir}/movirune-desktop %{buildroot}%{_bindir}/movirune-desktop
install -Dm644 %{_sourcedir}/org.movirune.desktop.desktop %{buildroot}%{_datadir}/applications/org.movirune.desktop.desktop
install -Dm644 %{_sourcedir}/icon-256.png %{buildroot}%{_datadir}/icons/hicolor/256x256/apps/org.movirune.desktop.png
install -Dm644 %{_sourcedir}/LICENSE %{buildroot}%{_licensedir}/movirune/LICENSE
%files
%{_bindir}/movirune-desktop
%{_datadir}/applications/org.movirune.desktop.desktop
%{_datadir}/icons/hicolor/256x256/apps/org.movirune.desktop.png
%license %{_licensedir}/movirune/LICENSE
SPEC
rpmbuild -bb --define "_topdir $top" --define "app_version $version" --define "revision $(git rev-list --count HEAD).$(git rev-parse --short HEAD)" "$top/SPECS/movirune.spec"
mkdir -p target/alpha
for file in "$top"/RPMS/*/*.rpm; do
  rpm -qpl "$file"
  rpm -qpR "$file"
  cp "$file" target/alpha/
  sha256sum "target/alpha/$(basename "$file")"
done
