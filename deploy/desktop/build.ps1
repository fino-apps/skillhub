param(
  [ValidateSet("amd64")]
  [string]$Arch = "amd64"
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $root

npm --prefix frontend ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$env:VITE_SKILLHUB_DESKTOP = "true"
$env:VITE_DESKTOP_DIRECTORY_PICKER = "true"
$env:VITE_API_BASE = ""
npm --prefix frontend run build -- --outDir ../backend/cmd/skillhub-server/desktop-assets
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$env:GOTOOLCHAIN = "go1.27.5"
$env:CGO_ENABLED = "1"
$env:GOFLAGS = "-tags=skillhub_desktop"

if ($env:SKILLHUB_MYGO) {
  Push-Location backend
  try {
    & $env:SKILLHUB_MYGO build -platform "windows/$Arch"
  } finally {
    Pop-Location
  }
} else {
  go -C backend run github.com/egoist/mygo/cmd/mygo@v0.10.0 build -platform "windows/$Arch"
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
