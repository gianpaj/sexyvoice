#!/usr/bin/env bash

set -euo pipefail

latest_header=$(awk '/^## \[/ { print; exit }' Changelog.md)
if [[ ! $latest_header =~ ^##\ \[([^]]+)\]\ -\ ([0-9]{4}-[0-9]{2}-[0-9]{2})$ ]]; then
  echo "Could not find a release header like '## [version] - YYYY-MM-DD' in Changelog.md" >&2
  exit 1
fi

VERSION="${BASH_REMATCH[1]}"
TAG="${BASH_REMATCH[2]}"

test "$(node -p "require('./apps/web/package.json').version")" = "$VERSION"

release_header="## [$VERSION] - $TAG"

awk -v header="$release_header" '
BEGIN { flag = 0 }
$0 == header { flag = 1 }
/^## / && flag && $0 != header { exit }
flag { print }
' Changelog.md > "/tmp/release-notes-$TAG.md"

git tag -a "$TAG" -m "Release $VERSION"
git push origin "$TAG"

gh release create "$TAG" \
  --title "Release $VERSION" \
  --notes-file "/tmp/release-notes-$TAG.md"
