#!/bin/bash
# Every benchmark of the webgpu-gguf engine as its own short run, each started only once the GPU
# is quiet (run-validate.mjs --quiet-gpu), then a summary table. Needs the model mirror on 8090
# and the app served at $URL (npm run build && npx vite preview --port 5198).
#
#   tools/webgpu-gguf/bench-all.sh [out-dir] [url]
set -u
OUT="${1:-bench-webgpu-gguf}"
URL="${2:-http://localhost:5198}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
run() { # name, args...
	local name="$1"
	shift
	echo "== $name"
	node "$HERE/run-validate.mjs" --url "$URL" --quiet-gpu --out "$OUT/$name.json" "$@" >"$OUT/$name.log" 2>&1 ||
		echo "   failed, see $OUT/$name.log"
}
for m in yue2-3b ftw-4.6b; do
	run "$m-ar" --run bench-ar --model "$m" --quant Q6_K
	for T in 250 1500 4500; do
		run "$m-nar-$T" --run bench-nar --model "$m" --quant Q6_K --narT "$T" --prefix 1500
	done
done
for d in map-vae rs-x3-v1; do
	run "vae-$d" --run bench-vae --decoders "$d" --vaeSec 60
done
node -e '
const fs = require("fs"), path = require("path");
const dir = process.argv[1];
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
	const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).results ?? {};
	for (const [k, v] of Object.entries(r)) if (k !== "device") console.log(f.replace(".json", ""), k, JSON.stringify(v));
}' "$OUT"
