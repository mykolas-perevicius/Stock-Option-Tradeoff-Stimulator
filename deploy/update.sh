#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ -n $current ]] || { echo "Run deploy.sh first" >&2; exit 1; }
git diff --quiet HEAD -- ../ || { echo "Commit or move tracked changes first" >&2; exit 1; }
git pull --ff-only
build_release
