#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:-amd64}
case "$arch" in
  amd64|arm64) ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
esac

node -e '
  const macos = require("./backend/mygo.json").macos || {};
  if ((macos.signingIdentity && macos.signingIdentity !== "-") || macos.notarize) {
    console.error("Custom DMG signing and notarization are not configured.");
    process.exit(1);
  }
'

npm --prefix frontend ci
VITE_SKILLHUB_DESKTOP=true VITE_DESKTOP_DIRECTORY_PICKER=true VITE_API_BASE='' \
  npm --prefix frontend run build -- --outDir ../backend/cmd/skillhub-server/desktop-assets

export GOTOOLCHAIN=go1.27.5 CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=13.0
export GOFLAGS=-tags=skillhub_desktop

tools_dir=''
custom_dmg=''
cleanup() {
  if [ -n "$tools_dir" ]; then rm -rf "$tools_dir"; fi
  if [ -n "$custom_dmg" ]; then rm -f "$custom_dmg"; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

# Ventura needs plain ditto and MyGo's hdiutil conversion fallback.
if LC_ALL=C /usr/bin/ditto --noclone 2>&1 | grep -q 'unrecognized option'; then
  tools_dir=$(mktemp -d)
  cat > "$tools_dir/ditto" <<'SH'
#!/bin/sh
if [ "${1:-}" = "--noclone" ]; then shift; fi
exec /usr/bin/ditto "$@"
SH
  cat > "$tools_dir/diskutil" <<'SH'
#!/bin/sh
if [ "$*" = 'image create from -h' ]; then exit 1; fi
exec /usr/sbin/diskutil "$@"
SH
  chmod +x "$tools_dir/ditto" "$tools_dir/diskutil"
  export PATH="$tools_dir:$PATH"
fi

if [ -n "${SKILLHUB_MYGO:-}" ]; then
  (cd backend && "$SKILLHUB_MYGO" build -platform "darwin/$arch")
else
  go -C backend run github.com/egoist/mygo/cmd/mygo@v0.10.0 build -platform "darwin/$arch"
fi

version=$(node -p 'require("./backend/mygo.json").version')
output_dir="$PWD/.fino/desktop/darwin-$arch"
custom_dmg="$output_dir/.skillhub-custom.dmg"
rm -f "$custom_dmg"
go -C backend run github.com/leaanthony/dmg/cmd/mkdmg@v0.0.0-20260731075144-3d3581c3dfa3 \
  -volname skillhub -app "$output_dir/skillhub.app" -output "$custom_dmg" \
  -applications-symlink=false \
  -background "$PWD/deploy/desktop/dmg-background.png" \
  -volume-icon "$output_dir/skillhub.app/Contents/Resources/AppIcon.icns" \
  -x 200 -y 120 -width 600 -height 400 -icon-size 112 -text-size 14
mv -f "$custom_dmg" "$output_dir/skillhub-$version-$arch.dmg"
