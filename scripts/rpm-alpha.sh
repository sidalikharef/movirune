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
common_dir=$(git rev-parse --path-format=absolute --git-common-dir)
canonical_root=$(dirname "$common_dir")
target_dir="$canonical_root/target/alpha"
max_alpha=0
while read -r dir; do
  for f in "$dir"/target/alpha/movirune-*.rpm; do
    [ -e "$f" ] || continue
    n=$(basename "$f" | sed -n 's/.*-0\.alpha\.\([0-9]\+\)\..*/\1/p')
    if [ -n "$n" ] && [ "$n" -gt "$max_alpha" ]; then
      max_alpha=$n
    fi
  done
done < <(git worktree list --porcelain | sed -n 's/^worktree //p')
alpha_number=$((max_alpha + 1))
revision_short=$(git rev-parse --short=12 HEAD)
revision="${alpha_number}.${revision_short}"
recovered_bytes=0
while read -r dir; do
  if [ -d "$dir/target/alpha" ]; then
    for f in "$dir"/target/alpha/movirune-*.rpm; do
      [ -e "$f" ] || continue
      size=$(stat -c %s "$f")
      recovered_bytes=$((recovered_bytes + size))
    done
  fi
done < <(git worktree list --porcelain | sed -n 's/^worktree //p')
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
rpmbuild -bb --define "_topdir $top" --define "app_version $version" --define "revision ${revision}" "$top/SPECS/movirune.spec"
rpm_file=""
for f in "$top"/RPMS/*/*.rpm; do
  [ -e "$f" ] || continue
  rpm_file="$f"
  break
done
if [ -z "$rpm_file" ]; then
  echo "expected one RPM in $top/RPMS" >&2
  exit 1
fi
test -f "$rpm_file"
rpm -qpl "$rpm_file"
rpm -qpR "$rpm_file"
while read -r dir; do
  if [ -d "$dir/target/alpha" ]; then
    find "$dir/target/alpha" -maxdepth 1 -type f -name 'movirune-*.rpm' -delete
  fi
done < <(git worktree list --porcelain | sed -n 's/^worktree //p')
mkdir -p "$target_dir"
cp "$rpm_file" "$target_dir/"
absolute="$(realpath "$target_dir/$(basename "$rpm_file")")"
test -f "$absolute"
sha="$(sha256sum "$absolute" | awk '{print $1}')"
rpm -qip "$absolute" | sed -n '1,18p'
rpm -qp --qf 'verified RPM: %{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\n' "$absolute"
printf 'RPM=%s\nSHA256=%s\nINSTALL=sudo dnf install --allowerasing %q\n' "$absolute" "$sha" "$absolute"
printf 'Recovered disk space: %s bytes\n' "$recovered_bytes"
while read -r dir; do
  status=$(git -C "$dir" status --porcelain 2>/dev/null || true)
  if [ -z "$status" ]; then
    git worktree remove --force "$dir" 2>/dev/null || true
  fi
done < <(git worktree list --porcelain | sed -n 's/^worktree //p')
git worktree prune
