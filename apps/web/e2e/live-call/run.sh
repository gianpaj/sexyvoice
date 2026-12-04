#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
web_dir="$PWD"
if [[ $# != 1 || ! -f "$1/src/agent.py" ]]; then
  printf '%s\n' 'Usage: pnpm --filter @sexyvoice/web test:e2e:call /absolute/path/to/sexycall' >&2
  exit 2
fi
agent_dir="$(cd "$1" && pwd)"
: "${XAI_API_KEY:?Set XAI_API_KEY for the live smoke test}"
call_smoke_xai_key="$XAI_API_KEY"
unset XAI_API_KEY

scratch_root="${TMPDIR:-/tmp}"
if [[ "$(stat -f -c %T "$scratch_root")" == tmpfs ]]; then
  scratch_root="${XDG_CACHE_HOME:-$HOME/.cache}/agent-work"
  mkdir -p "$scratch_root"
fi
scratch="$(mktemp -d "$scratch_root/sexyvoice-call-smoke.XXXXXXXX")"
project="sexyvoice-call-smoke-${scratch##*.}"
results="$web_dir/test-results/live-call"
mkdir -p "$results"
worker_pid=
db_started=
livekit_started=
cleanup() {
  if [[ -n "$worker_pid" ]]; then
    kill -TERM "$worker_pid" 2>/dev/null || true
    wait "$worker_pid" 2>/dev/null || true
  fi
  if [[ -n "$livekit_started" ]]; then
    docker rm -f "$project" >/dev/null || true
  fi
  if [[ -n "$db_started" ]]; then
    timeout -k 5s 30s supabase stop --project-id "$project" --workdir "$scratch" --no-backup >/dev/null || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir "$scratch/supabase"
sed -E \
  -e "s/^project_id = .*/project_id = \"$project\"/" \
  -e 's/5432([0-9])/5832\1/g' \
  -e '/^\[db.seed\]/i [db.migrations]\nenabled = false\n' \
  -e '/^\[db.seed\]/,/^\[realtime\]/s/^enabled = true$/enabled = false/' \
  supabase/config.toml > "$scratch/supabase/config.toml"
ln -s "$web_dir/supabase/migrations" "$scratch/supabase/migrations"

db_started=1
timeout -k 5s 180s supabase start --workdir "$scratch" \
  --exclude realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >/dev/null
sed -i '/^\[db.migrations\]$/{n;s/enabled = false/enabled = true/;}' "$scratch/supabase/config.toml"
timeout -k 5s 90s supabase migration up --local --workdir "$scratch"
supabase status --workdir "$scratch" -o json > "$scratch/supabase.json"
node e2e/live-call/seed.mjs "$scratch/supabase.json" > "$scratch/fixture.json"

docker run --rm --detach --name "$project" --network host livekit/livekit-server:v1.13.7 --dev >/dev/null
livekit_started=1
curl --silent --fail --retry 8 --retry-connrefused http://127.0.0.1:7880 >/dev/null
[[ "$(docker inspect --format '{{.State.Running}}' "$project")" == true ]]

# CI prepares a redacted artifact from this local log on failure.
(
  cd "$scratch"
  export XAI_API_KEY="$call_smoke_xai_key"
  export LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret
  export LIVEKIT_AGENT_NAME=sexycall-smoke SUPABASE_URL=http://127.0.0.1:58321
  export SUPABASE_SERVICE_ROLE_KEY="$(node -p 'require("./supabase.json").SERVICE_ROLE_KEY')"
  export SUPABASE_SECRET_KEY="$(node -p 'require("./supabase.json").SECRET_KEY')"
  export SENTRY_DSN= AXIOM_TOKEN=
  exec "$agent_dir/.venv/bin/python" "$agent_dir/src/agent.py" dev --no-reload
) > "$results/worker.log" 2>&1 &
worker_pid=$!
if ! timeout -k 5s 45s bash -c '
  until grep -Fq "registered worker" "$1"; do
    kill -0 "$2" 2>/dev/null || exit 1
    sleep 1
  done
' _ "$results/worker.log" "$worker_pid"; then
  printf 'Worker did not register. See %s/worker.log\n' "$results" >&2
  exit 1
fi

export CALL_SMOKE_FIXTURE="$scratch/fixture.json"
timeout -k 5s 120s pnpm run build:content
timeout -k 5s 170s pnpm exec playwright test --config e2e/live-call/playwright.config.ts
