#!/usr/bin/env bash
# Create a protected preview in the isolated project and check that its origin can use the API.
set -euo pipefail

if [[ $# != 2 || "$1" != '--deploy' || ! "$2" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Uso: scripts/quality-gate/deploy-clinical-workspace-preview.sh --deploy SHA_ESATTO' >&2
  exit 2
fi
: "${VERCEL_TOKEN:?Configura la variabile VERCEL_TOKEN.}"

readonly release_sha="$2"
readonly team_id=team_P8yHboFntuOI9pT0zdgbJAqU
readonly project_id=prj_521wrOk01zqRUqFym41yxJw5KS3u
readonly api_origin=https://development-backend-development-a4a4.up.railway.app
readonly vercel_cli="${CLINICOS_VERCEL_CLI:-vercel}"
repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

if [[ "$(git rev-parse HEAD)" != "$release_sha" ]] || ! git diff --quiet || ! git diff --cached --quiet; then
  echo 'La preview richiede il checkout esatto della revisione e un albero tracciato pulito.' >&2
  exit 1
fi

project="$(curl -fsS --max-time 15 -H "Authorization: Bearer $VERCEL_TOKEN" \
  "https://api.vercel.com/v9/projects/$project_id?teamId=$team_id")"
if ! jq -e --arg id "$project_id" '
  .id == $id and .name == "clinicos-development-isolated" and .rootDirectory == "frontend" and
  (.ssoProtection.deploymentType == "all_except_custom_domains" or .ssoProtection.deploymentType == "all")
' >/dev/null <<<"$project"; then
  echo 'Progetto isolato non verificato o protezione preview non attiva.' >&2
  exit 1
fi

release_dir="$(mktemp -d)"
trap 'rm -rf -- "$release_dir"' EXIT
git archive "$release_sha" frontend package.json package-lock.json .vercelignore | tar -x -C "$release_dir"

cd "$release_dir"
export VERCEL_ORG_ID="$team_id" VERCEL_PROJECT_ID="$project_id"
release_result="$("$vercel_cli" deploy --archive=tgz --yes --json --token "$VERCEL_TOKEN" \
  --build-env VITE_CLINICAL_WORKSPACE=true --build-env VITE_CLINICAL_DESIGN_PREVIEW=false \
  --build-env VITE_CLINICOS_WEB_MCP=false --build-env "VITE_API_URL=$api_origin" \
  --meta "clinicOSCommit=$release_sha" --meta clinicOSPreview=clinical-workspace)"
preview="$(jq -er '
  .deployment | select(.readyState == "READY" and .target == null) |
  select(.deploymentProtection | index("vercel_authentication")) | .url
' <<<"$release_result")" || {
  echo 'Il provider non ha confermato una preview pronta e protetta. Verifica prima di riprovare.' >&2
  exit 1
}
if [[ ! "$preview" =~ ^https://clinicos-development-isolated-[a-zA-Z0-9-]+\.vercel\.app$ ]]; then
  echo 'URL preview non riconosciuto. Verifica la risposta del provider prima di riprovare.' >&2
  exit 1
fi

deployment="$(curl -fsS --max-time 15 -H "Authorization: Bearer $VERCEL_TOKEN" \
  "https://api.vercel.com/v13/deployments/${preview#https://}?teamId=$team_id")"
if ! jq -e --arg id "$project_id" --arg commit "$release_sha" '
  .projectId == $id and .target == null and .readyState == "READY" and
  .meta.clinicOSCommit == $commit
' >/dev/null <<<"$deployment"; then
  echo 'La preview non corrisponde alla revisione o al progetto isolato.' >&2
  exit 1
fi

printf 'Preview protetta: %s\n' "$preview"
curl -fsS --max-time 15 -X OPTIONS -H "Origin: $preview" \
  -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization' \
  -D "$release_dir/cors-headers" -o /dev/null "$api_origin/auth/me" || {
    echo 'La verifica CORS sul backend isolato è bloccata. La preview richiede collaudo.' >&2
    exit 1
  }
if ! tr -d '\r' <"$release_dir/cors-headers" | grep -Fxi "access-control-allow-origin: $preview"; then
  echo 'Il backend isolato non ha autorizzato l’origine esatta della preview.' >&2
  exit 1
fi
echo 'Origine API verificata. Eseguire il collaudo autenticato prima della condivisione.'
