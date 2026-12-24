#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || ( "$1" != '--stage' && "$1" != '--activate' ) ]]; then
  echo 'Uso: deploy-ui-comparison.sh --stage SHA | --activate ID_DEPLOYMENT' >&2
  exit 2
fi
: "${VERCEL_TOKEN:?Configura VERCEL_TOKEN.}"
readonly team=team_P8yHboFntuOI9pT0zdgbJAqU
readonly project=prj_6eDFTx8o4IoZhCXr4Sd7LX6dteo6
readonly site=clinicos-eosin.vercel.app
readonly scope=lucalavia-2482s-projects
readonly cli="${CLINICOS_VERCEL_CLI:-vercel}"
readonly api=https://clinicos-backend-production-df88.up.railway.app
export VERCEL_ORG_ID="$team" VERCEL_PROJECT_ID="$project"

deployment() {
  curl -fsS --max-time 15 -H "Authorization: Bearer $VERCEL_TOKEN" \
    "https://api.vercel.com/v13/deployments/$1?teamId=$team"
}

current="$(deployment "$site")"
previous="$(jq -er --arg p "$project" 'select(.projectId == $p and .target == "production" and .readyState == "READY") | .id' <<<"$current")"
legacy="$(jq -er '.meta.clinicOSCommit | select(test("^[a-f0-9]{40}$"))' <<<"$current")"

if [[ "$1" == '--stage' ]]; then
  candidate="$2"
  [[ "$candidate" =~ ^[a-f0-9]{40}$ ]]
  cd "$(git rev-parse --show-toplevel)"
  [[ "$(git rev-parse HEAD)" == "$candidate" ]]
  git diff --quiet
  git diff --cached --quiet
  git diff --quiet "$legacy" "$candidate" -- backend prisma clinicos-ai-runtime package-lock.json frontend/package.json

  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  git archive "$candidate" frontend package.json package-lock.json .vercelignore | tar -x -C "$stage"
  mkdir -p "$stage/frontend/comparison-legacy"
  git archive "$legacy" frontend | tar --strip-components=1 -x -C "$stage/frontend/comparison-legacy"
  jq '.buildCommand = "node scripts/build-ui-comparison.mjs"' "$stage/frontend/vercel.json" > "$stage/vercel.tmp"
  mv "$stage/vercel.tmp" "$stage/frontend/vercel.json"

  cd "$stage"
  "$cli" deploy --prod --skip-domain --archive=tgz --yes --json --token "$VERCEL_TOKEN" \
    --build-env "VITE_API_URL=$api" --build-env VITE_CLINICOS_WEB_MCP=false \
    --meta "clinicOSCommit=$legacy" --meta "clinicOSNewUICommit=$candidate" \
    --meta "clinicOSPreviousDeployment=$previous"
  exit
fi

[[ "$2" =~ ^dpl_[a-zA-Z0-9]+$ ]]
next="$(deployment "$2")"
url="$(jq -er --arg p "$project" --arg previous "$previous" --arg legacy "$legacy" '
  select(.projectId == $p and .target == "production" and .readyState == "READY" and
    .meta.clinicOSPreviousDeployment == $previous and .meta.clinicOSCommit == $legacy and
    (.meta.clinicOSNewUICommit | test("^[a-f0-9]{40}$"))) | .url
' <<<"$next")"
"$cli" alias set "$url" "$site" --scope "$scope" --token "$VERCEL_TOKEN"
