"""Print the result of `run.mjs song ...` (saved to a file) and write its WAV next to it.
  node tools/onnx/browser/run.mjs --gpumem song ... > song.out; python3 tools/onnx/browser/show_song.py song.out song.wav"""
import base64
import json
import sys

t = open(sys.argv[1]).read()
i = t.find('{\n "ok"')
if i < 0:
    print(t[-3000:])
    sys.exit(1)
d = json.loads(t[i:])
if not d["ok"]:
    print(d["error"])
    sys.exit(1)
v = d["value"]
wav = base64.b64decode(v.pop("wavBase64"))
if len(sys.argv) > 2:
    open(sys.argv[2], "wb").write(wav)
print(json.dumps({k: v[k] for k in ("wallMs", "timings", "frames", "truncated", "audio")}, indent=1))
print("\n".join(v["log"]))
print("score:\n" + v["score"][:800])
print("first tokens", v["tokens"][:20])
print("GPU process peak MB", d.get("gpuProcessPeakMB"))
