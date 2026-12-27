#!/usr/bin/env bash
# 构建并把 dist/ 发布到 GitHub Pages（gh-pages 分支）。
# 用法：bash scripts/deploy-pages.sh
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTE="$(git remote get-url origin)"
echo "==> 构建"
npm run build

echo "==> 发布到 gh-pages 分支（${REMOTE}）"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp -R dist/. "$TMP/"
touch "$TMP/.nojekyll"

cd "$TMP"
git init -q -b gh-pages
git add -A
git commit -q -m "deploy: $(date '+%Y-%m-%d %H:%M:%S')"
git push -q -f "$REMOTE" gh-pages
echo "==> 已推送。GitHub Pages 通常 1 分钟内生效。"
