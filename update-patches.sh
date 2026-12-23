#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

query="author:ErrorNoInternet type:pr is:merged is:public -user:ErrorNoInternet"
patches=$(gh api --method GET search/issues -f q="$query" -f sort=created -F per_page=100 --jq '
  if .incomplete_results then error("incomplete search results") end
  | .items[] | "  \"\(.repository_url | sub(".*/repos/"; ""))#\(.number)\","')

printf 'export const patches = [\n%s\n]\n' "$patches" >public/scripts/patches.js
