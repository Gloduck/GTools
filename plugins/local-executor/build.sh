#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  -h|--help) echo 'Usage: bash build.sh  Build the Android, Python and PowerShell executors in dist/.'; exit 0 ;;
  "") ;;
  *) echo 'Unknown argument. Use --help.' >&2; exit 2 ;;
esac

cd "$(dirname "${BASH_SOURCE[0]}")"
bash android/build.sh --output-dir dist
cp python/bootstrap.sh python/executor.py powershell/bootstrap.ps1 powershell/executor.ps1 dist/
