#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:-amd64}
case "$arch" in
  amd64|arm64) ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
esac

npm --prefix frontend ci
VITE_SKILLHUB_DESKTOP=true VITE_DESKTOP_DIRECTORY_PICKER=true VITE_API_BASE='' \
  npm --prefix frontend run build -- --outDir ../backend/cmd/skillhub-server/desktop-assets

export GOTOOLCHAIN=go1.27.4 CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=13.0
export GOFLAGS=-tags=skillhub_desktop

helper_dir="backend/resources/darwin-$arch"
helper="$helper_dir/skillhub-mcp"
mkdir -p "$helper_dir"
if [ -e "$helper" ]; then
  echo "Refusing to overwrite existing $helper" >&2
  exit 1
fi
tools_dir=''
cleanup() {
  rm -f "$helper"
  rmdir "$helper_dir" 2>/dev/null || true
  if [ -n "$tools_dir" ]; then rm -rf "$tools_dir"; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
GOOS=darwin GOARCH="$arch" go -C backend build -o "resources/darwin-$arch/skillhub-mcp" ./cmd/skillhub-mcp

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
