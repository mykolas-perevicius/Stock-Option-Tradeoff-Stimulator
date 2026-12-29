#!/usr/bin/env bash
# Run only in a disposable local stack. All requests stay on loopback.
set -euo pipefail
cd "$(dirname "$0")/.."
edge=(docker compose -f edge.yaml)
[[ $("${edge[@]}" exec -T gateway printenv SITE_HOST) == localhost ]]
port=$("${edge[@]}" port gateway 443)
port=${port##*:}
scratch=$(mktemp -d)
echo static-test >"$scratch/index.html"
monitor() {
  while [[ ! -e $scratch/done ]]; do
    curl -kfsS --max-time 3 --noproxy '*' "https://localhost:$port/api/prices/health" |
      grep -q healthy
    echo ok
    sleep 0.1
  done
}
monitor >"$scratch/requests" &
pid=$!
trap 'touch "$scratch/done"' EXIT
./add-site static.localhost --static "$scratch"
./add-site image.localhost --image caddy:2-alpine --port 80
curl -kfsS --noproxy '*' --resolve "static.localhost:$port:127.0.0.1" \
  "https://static.localhost:$port/" | grep -q static-test
./status
if ./add-site static.localhost --static "$scratch"; then exit 1; fi
if ./add-site ../unsafe --static "$scratch"; then exit 1; fi
./remove-site static.localhost
./remove-site image.localhost
touch "$scratch/done"
wait "$pid"
test ! -e sites/static.localhost.caddy
test ! -e sites/image.localhost.caddy
echo "Successful primary requests during changes: $(wc -l <"$scratch/requests")"
