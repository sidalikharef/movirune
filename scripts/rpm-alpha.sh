#!/usr/bin/env bash
# Local Fedora test package only. No installation, signing or publishing.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(cargo metadata --locked --no-deps --format-version=1 | python3 -c 'import json,sys;print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"]=="movirune-desktop"))')
# Alpha RPMs default to the production alpha account service. Runtime
# MOVIRUNE_ACCOUNT_ORIGIN can still override it explicitly.
export MOVIRUNE_ALPHA_ACCOUNT_ORIGIN="${MOVIRUNE_ALPHA_ACCOUNT_ORIGIN:-https://movirune-server.sidalikharef.cc}"
pnpm --filter @movirune/desktop build
cargo build --locked --release -p movirune-desktop --features custom-protocol
grep -aq "movirune-server.sidalikharef.cc" target/release/movirune-desktop || {
  echo "production alpha account endpoint missing from desktop binary" >&2
  exit 1
}
top=$(mktemp -d)
trap 'rm -rf "$top"' EXIT
mkdir -p "$top"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
cp target/release/movirune-desktop "$top/SOURCES/"
cp assets/branding/icon-256.png LICENSE "$top/SOURCES/"
cp crates/movirune-mpv/resources/uosc/LICENSE.LGPL "$top/SOURCES/LICENSE.uosc.LGPL"
cp crates/movirune-mpv/resources/uosc/LICENSE-MaterialIcons.txt "$top/SOURCES/LICENSE.MaterialIcons.txt"
cp crates/movirune-mpv/resources/uosc/NOTICE.md "$top/SOURCES/NOTICE.uosc.md"
cp apps/desktop/src-tauri/player-ui/NOTICE.md "$top/SOURCES/NOTICE.nuvio-player-ui.md"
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
License: GPL-3.0-or-later AND LGPL-2.1-only AND Apache-2.0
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
install -Dm644 %{_sourcedir}/LICENSE.uosc.LGPL %{buildroot}%{_licensedir}/movirune/uosc/LICENSE.LGPL
install -Dm644 %{_sourcedir}/LICENSE.MaterialIcons.txt %{buildroot}%{_licensedir}/movirune/uosc/LICENSE-MaterialIcons.txt
install -Dm644 %{_sourcedir}/NOTICE.uosc.md %{buildroot}%{_licensedir}/movirune/uosc/NOTICE.md
install -Dm644 %{_sourcedir}/NOTICE.nuvio-player-ui.md %{buildroot}%{_licensedir}/movirune/player-ui/NOTICE.md
%files
%{_bindir}/movirune-desktop
%{_datadir}/applications/org.movirune.desktop.desktop
%{_datadir}/icons/hicolor/256x256/apps/org.movirune.desktop.png
%license %{_licensedir}/movirune/LICENSE
%license %{_licensedir}/movirune/uosc/LICENSE.LGPL
%license %{_licensedir}/movirune/uosc/LICENSE-MaterialIcons.txt
%license %{_licensedir}/movirune/uosc/NOTICE.md
%license %{_licensedir}/movirune/player-ui/NOTICE.md
SPEC
revision_count=$(git rev-list --count HEAD)
revision_short=$(git rev-parse --short=12 HEAD)
revision="${revision_count}.${revision_short}"
rpmbuild -bb --define "_topdir $top" --define "app_version $version" --define "revision ${revision}" "$top/SPECS/movirune.spec"
mkdir -p target/alpha
shopt -s nullglob
rpms=("$top"/RPMS/*/*.rpm)
[ "${#rpms[@]}" -eq 1 ] || { echo "expected exactly one RPM, found ${#rpms[@]}" >&2; exit 1; }
for file in "${rpms[@]}"; do
  test -f "$file"
  rpm -qpl "$file"
  rpm -qpR "$file"
  cp "$file" target/alpha/
  absolute="$(realpath "target/alpha/$(basename "$file")")"
  test -f "$absolute"
  sha="$(sha256sum "$absolute" | awk '{print $1}')"
  rpm -qip "$absolute" | sed -n '1,18p'
  rpm -qp --qf 'verified RPM: %{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\n' "$absolute"
  printf 'RPM=%s\nSHA256=%s\nINSTALL=sudo dnf install --allowerasing %q\n' "$absolute" "$sha" "$absolute"
done
