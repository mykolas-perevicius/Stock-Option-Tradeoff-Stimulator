#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ -n $previous ]] || { echo "No previous release recorded" >&2; exit 1; }
activate "$previous"
