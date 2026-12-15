#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
version=$(node -p "require('./package.json').version")
pkg="browser_control-$version.difypkg"
grep -Fxq "version: $version" plugins/browser_control/manifest.yaml
if [ -n "${DIFY_CLI:-}" ] || command -v dify >/dev/null 2>&1; then
  "${DIFY_CLI:-dify}" plugin package plugins/browser_control -o "dist/$pkg"
else
  docker run --rm -v "$PWD/plugins/browser_control:/work/browser_control:ro" \
    -v "$PWD/dist:/out" --entrypoint /app/commandline \
    "${DIFY_PLUGIN_DAEMON_IMAGE:-langgenius/dify-plugin-daemon:0.6.14-local}" \
    plugin package /work/browser_control -o "/out/$pkg"
fi
python3 deploy/bundle.py "$version"
