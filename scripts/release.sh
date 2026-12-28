#!/bin/sh
# Builds the commit that users install: only the files the plugin needs, so tests, evals and repo docs never reach them (an install
# copies the whole commit). Changes no branch and no working file. Prints the commit to pin in the eververb catalog.
#   sh scripts/release.sh [ref, default origin/main]
set -eu
ref=$(git rev-parse --verify "${1:-origin/main}^{commit}")
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export GIT_INDEX_FILE="$dir/index"
# package.json stays: its "type": "module" is how Node 20 reads the vendored .js files.
git ls-tree -r --full-tree "$ref" -- .claude-plugin/plugin.json LICENSE package.json hooks skills > "$dir/files"
git update-index --add --index-info < "$dir/files"
git commit-tree "$(git write-tree)" -m "everjobs plugin files from $ref"
