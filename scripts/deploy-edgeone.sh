#!/usr/bin/env bash
# 构建并部署到腾讯云 EdgeOne Makers（海外加速区域，免备案），包含：
#   - dist/ 静态站点
#   - cloud-functions/tp-proxy 同域 Token Plan 代理（/tp-proxy/*）
#
# 首次使用先登录：npx edgeone login --site china
# 用法：bash scripts/deploy-edgeone.sh
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="${EDGEONE_PROJECT:-jiaji-site}"
AREA="${EDGEONE_AREA:-overseas}"

echo "==> 构建"
npm run build

echo "==> 组装部署目录"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R dist/. "$STAGE/"
cp -R edgeone/cloud-functions "$STAGE/cloud-functions"
cp edgeone/edgeone.json "$STAGE/edgeone.json"

echo "==> 部署到 EdgeOne Makers 项目 ${PROJECT}（区域 ${AREA}）"
npx edgeone makers deploy "$STAGE" -n "$PROJECT" --area "$AREA" -e production --json
