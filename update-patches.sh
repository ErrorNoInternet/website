#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

query="author:ErrorNoInternet+type:pr+is:merged+-user:ErrorNoInternet"
patches=$(curl -fsS "https://api.github.com/search/issues?q=$query&per_page=100&sort=created" |
  jq -r '.items[] | "  \"\(.repository_url | sub(".*/repos/"; ""))#\(.number)\","')

printf 'export const patches = [\n%s\n]\n' "$patches" >public/scripts/patches.js
