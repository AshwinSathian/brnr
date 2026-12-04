#!/usr/bin/env bash
# Times brnr-e2ee 2.0 (bench.mjs) on Hermes (the host CLI shipped with React Native) and on node.
# `--node-only` skips Hermes. Bench only: poly.mjs uses a fast non-cryptographic PRNG.
# The root node_modules still holds brnr-e2ee 1.1.0 for brnr-mobile, so the bundle takes 2.0.0
# from brnr-contracts.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$(mktemp -d)"
cd "$ROOT"
npx esbuild scripts/hermes-bench/bench.mjs --bundle --format=iife --target=es2020 --platform=neutral \
  --main-fields=module,main --alias:brnr-e2ee=./brnr-contracts/node_modules/brnr-e2ee \
  --outfile="$OUT/bench.js" --log-level=error
if [ "${1:-}" != "--node-only" ]; then
  node -e '
const babel=require("@babel/core");const fs=require("fs");
const out=babel.transformSync(fs.readFileSync(process.argv[1],"utf8"),{babelrc:false,configFile:false,compact:true,sourceType:"script",
  presets:[[require.resolve("@react-native/babel-preset"),{enableBabelRuntime:false,disableImportExportTransform:true}]],caller:{name:"metro",platform:"ios"}});
fs.writeFileSync(process.argv[2],out.code);' "$OUT/bench.js" "$OUT/bench.hermes.js"
  HERMES="node_modules/react-native/sdks/hermesc/osx-bin"
  "$HERMES/hermesc" -O -emit-binary -out "$OUT/bench.hbc" "$OUT/bench.hermes.js"
  "$HERMES/hermes" "$OUT/bench.hbc"
fi
node "$OUT/bench.js"
