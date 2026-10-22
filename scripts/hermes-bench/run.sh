#!/usr/bin/env bash
# Times the plan §6.4 / SPEC §17 worst-case decrypt on Hermes (host CLI shipped with React
# Native). Bench only: poly.mjs uses a fast non-cryptographic PRNG.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$(mktemp -d)"
cd "$ROOT"
npx esbuild scripts/hermes-bench/bench.mjs --bundle --format=iife --target=es2020 --platform=neutral \
  --main-fields=module,main --outfile="$OUT/bench.js" --log-level=warning
node -e '
const babel=require("@babel/core");const fs=require("fs");
const out=babel.transformSync(fs.readFileSync(process.argv[1],"utf8"),{babelrc:false,configFile:false,compact:true,sourceType:"script",
  presets:[[require.resolve("@react-native/babel-preset"),{enableBabelRuntime:false,disableImportExportTransform:true}]],caller:{name:"metro",platform:"ios"}});
fs.writeFileSync(process.argv[2],out.code);' "$OUT/bench.js" "$OUT/bench.hermes.js"
HERMES="node_modules/react-native/sdks/hermesc/osx-bin"
"$HERMES/hermesc" -O -emit-binary -out "$OUT/bench.hbc" "$OUT/bench.hermes.js"
"$HERMES/hermes" "$OUT/bench.hbc"
node "$OUT/bench.js"
