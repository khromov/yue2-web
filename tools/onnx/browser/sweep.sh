#!/bin/sh
# Run one bench call under several values of a session config entry (or EP option) and print a
# line per value. Usage (from the repo root, dev server on 5180, mirror on 8091):
#   sh tools/onnx/browser/sweep.sh ep.webgpuexecutionprovider.sessionBufferPoolGenerations "1 0" \
#      '"yue2-3b"' '"q8"' '{"prefill":1500,"decodeSteps":32,"skipNAR":true}'
key=$1
values=$2
shift 2
for v in $values; do
	node tools/onnx/browser/run.mjs --gpumem --globals "{\"__onnxExtra\":{\"$key\":\"$v\"}}" bench '"http://localhost:8091"' "$@" 2>&1 |
		grep -v '^\[page' |
		python3 -c "import json,sys; t=sys.stdin.read(); d=json.loads(t[t.index('{'):]); print('$key=$v', json.dumps(d['value'] if d['ok'] else d['error'][:600]), 'gpuPeakMB', d.get('gpuProcessPeakMB'))"
done
