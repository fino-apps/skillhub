#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mode="${1:-full}"

case "${mode}" in
  full)
    [[ -f frontend/package.json ]] && { echo "==> frontend build & test"; npm --prefix frontend run build; npm --prefix frontend test; }
    [[ -f backend/Makefile ]] && { echo "==> backend verify"; make -C backend verify; }
    [[ -f go/go.mod ]] && { echo "==> go verify"; make -C go -f ../backend/Makefile verify; }
    echo "==> git diff --check"
    git --no-pager diff --check
    echo "==> verify passed"
    ;;
  --fast)
    [[ -f frontend/package.json ]] && { echo "==> frontend check & test"; npm --prefix frontend run check; npm --prefix frontend test; }
    [[ -f backend/Makefile ]] && { echo "==> backend vet & test-fast"; make -C backend vet; make -C backend test-fast; }
    [[ -f go/go.mod ]] && { echo "==> go vet & test-fast"; make -C go -f ../backend/Makefile vet; make -C go -f ../backend/Makefile test-fast; }
    echo "==> git diff --check"
    git --no-pager diff --check
    echo "==> verify --fast passed"
    ;;
  *)
    echo "Usage: .githooks/verify.sh [--fast]" >&2
    exit 2
    ;;
esac
