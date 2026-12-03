#!/bin/bash
# Publish to GitHub Pages: stamp one version on every script and style URL so
# phones fetch the new code instead of a cached copy, then commit and push.
# Usage: tools/deploy.sh "what changed"
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(date +%y%m%d%H%M)
sed -i '' -E "s/(\.(css|js))\?v=[0-9a-z]+/\1?v=$V/g" index.html
sed -i '' -E "s#(assets/art/[a-z_0-9]+\.webp)(\?v=[0-9a-z]+)?#\1?v=$V#g" index.html
find js -name '*.js' -exec sed -i '' -E \
  -e "s/(from '\.{1,2}\/[^'?]+\.js)(\?v=[0-9a-z]+)?'/\1?v=$V'/g" \
  -e "s/(import\('\.{1,2}\/[^'?]+\.js)(\?v=[0-9a-z]+)?'/\1?v=$V'/g" {} +
printf '{"v":"%s"}\n' "$V" > version.json
git add -A
git commit -qm "${1:-Update}"
git push -q origin main
echo "Deployed $V"
