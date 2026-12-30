#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
mkdir -p backups
archive="backups/options-$(date -u +%Y%m%d%H%M%S).tar.gz"
# Read root-owned certificate keys without granting the host user extra access.
gateway run -T --rm --no-deps -v "$PWD:/kit:ro" --entrypoint tar gateway \
  -czf - -C / data config kit/.env kit/Edgefile kit/edge.yaml kit/sites kit/state/active kit/state/releases \
  > "$archive.partial"
tar -tzf "$archive.partial" >/dev/null
mv "$archive.partial" "$archive"
echo "$PWD/$archive"
