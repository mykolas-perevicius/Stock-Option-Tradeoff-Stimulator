# Shared by the four entry points. Run from a dedicated server checkout.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077
[[ -f .env ]] || { echo "Copy .env.example to deploy/.env first" >&2; exit 1; }
mkdir -p state/releases sites
exec 9>state/lock
flock -n 9 || { echo "Another operation is running" >&2; exit 1; }
current='' previous=''
if [[ -f state/active ]]; then
  # shellcheck disable=SC2034  # previous is consumed by rollback.sh
  read -r current previous < state/active
fi

app() {
  local tag=$1
  shift
  RELEASE="$tag" docker compose --project-directory "$PWD" --env-file .env \
    -f "state/releases/$tag/compose.yaml" "$@"
}

gateway() {
  docker compose --env-file .env -f edge.yaml "$@"
}

start_release() {
  app "$1" up -d --no-build --pull never --remove-orphans --wait --wait-timeout 150
}

activate() {
  local next=$1
  if ! start_release "$next" ||
     { [[ ${verify_routes:-0} == 1 ]] && ! python3 fleet.py check; }; then
    if [[ -n $current ]]; then
      echo "Restoring $current" >&2
      start_release "$current"
    fi
    exit 1
  fi
  printf '%s %s\n' "$next" "$current" > state/active.new
  mv state/active.new state/active
}

build_release() {
  local tag
  tag="$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
  mkdir "state/releases/$tag"
  cp compose.yaml "state/releases/$tag/"
  app "$tag" config -q
  for service in prices ai web; do
    app "$tag" build "$@" "$service"
  done
  activate "$tag"
}
