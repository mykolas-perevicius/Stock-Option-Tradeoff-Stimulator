#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
docker network inspect shared-edge >/dev/null 2>&1 || docker network create shared-edge
gateway config -q
gateway run --rm --no-deps gateway caddy validate --config /etc/caddy/Caddyfile
build_release
gateway up -d --force-recreate --wait --wait-timeout 120
