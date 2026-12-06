"""MultiHeadAttention variants for the NAR block over the AR prefix (non-causal), to find which one
takes onnxruntime-web's flash-attention path. Reference outputs included for a small case.
  uv run python dev/make_mha_probes.py OUT_DIR"""
import json
import math
import sys

import numpy as np
import onnx
from onnx import TensorProto as TP, helper as oh

OUT = sys.argv[1]
NH, NKV, HD = 16, 8, 128


def vi(n, t, s):
    return oh.make_tensor_value_info(n, t, s)


def save(nodes, name, inputs, outputs):
    g = oh.make_graph(nodes, name, inputs, outputs)
    m = oh.make_model(g, opset_imports=[oh.make_opsetid("", 21), oh.make_opsetid("com.microsoft", 1)])
    m.ir_version = 10
    onnx.save(m, f"{OUT}/{name}.onnx")


F16 = TP.FLOAT16
# A: current export: folded q [1, 2N, 1024], K/V = concat(prefix, block) BNSH, no past
save([oh.make_node("MultiHeadAttention", ["q", "k", "v"], ["out"], domain="com.microsoft", num_heads=NKV,
                   scale=1 / math.sqrt(HD), unidirectional=0)], "mhaA",
     [vi("q", F16, [1, "Q", NKV * HD]), vi("k", F16, [1, NKV, "L", HD]), vi("v", F16, [1, NKV, "L", HD])],
     [vi("out", F16, [1, "Q", NKV * HD])])
# B: folded q, block K/V BSNH [1, N, 1024] + past (prefix) BNSH, present outputs
save([oh.make_node("MultiHeadAttention", ["q", "k", "v", "", "", "", "past_key", "past_value"],
                   ["out", "present_key", "present_value"], domain="com.microsoft", num_heads=NKV,
                   scale=1 / math.sqrt(HD), unidirectional=0)], "mhaB",
     [vi("q", F16, [1, "Q", NKV * HD]), vi("k", F16, [1, "N", NKV * HD]), vi("v", F16, [1, "N", NKV * HD]),
      vi("past_key", F16, [1, NKV, "P", HD]), vi("past_value", F16, [1, NKV, "P", HD])],
     [vi("out", F16, [1, "Q", NKV * HD]), vi("present_key", F16, [1, NKV, "L", HD]),
      vi("present_value", F16, [1, NKV, "L", HD])])
# C: 16 heads (K/V expanded), q [1, N, 2048], block K/V BSNH [1, N, 2048] + past [1, 16, P, 128]
save([oh.make_node("MultiHeadAttention", ["q", "k", "v", "", "", "", "past_key", "past_value"],
                   ["out", "present_key", "present_value"], domain="com.microsoft", num_heads=NH,
                   scale=1 / math.sqrt(HD), unidirectional=0)], "mhaC",
     [vi("q", F16, [1, "N", NH * HD]), vi("k", F16, [1, "N", NH * HD]), vi("v", F16, [1, "N", NH * HD]),
      vi("past_key", F16, [1, NH, "P", HD]), vi("past_value", F16, [1, NH, "P", HD])],
     [vi("out", F16, [1, "N", NH * HD]), vi("present_key", F16, [1, NH, "L", HD]),
      vi("present_value", F16, [1, NH, "L", HD])])

# small reference: N block rows, P prefix rows, folded layout
rng = np.random.default_rng(1)
N, P = 150, 230
q = rng.standard_normal((N, NH, HD)).astype(np.float16)
kb = rng.standard_normal((N, NKV, HD)).astype(np.float16)
vb = rng.standard_normal((N, NKV, HD)).astype(np.float16)
kp = rng.standard_normal((NKV, P, HD)).astype(np.float16)
vp = rng.standard_normal((NKV, P, HD)).astype(np.float16)
K = np.concatenate([kp, kb.transpose(1, 0, 2)], 1).astype(np.float32)  # [8, P+N, 128]
V = np.concatenate([vp, vb.transpose(1, 0, 2)], 1).astype(np.float32)
out = np.zeros((N, NH, HD), np.float32)
for h in range(NH):
    s = q[:, h].astype(np.float32) @ K[h // 2].T / math.sqrt(HD)
    p = np.exp(s - s.max(-1, keepdims=True))
    p /= p.sum(-1, keepdims=True)
    out[:, h] = p @ V[h // 2]
blobs = {"q": q, "kb": kb, "vb": vb, "kp": kp, "vp": vp, "out": out}
index, off = {}, 0
with open(f"{OUT}/mha.bin", "wb") as f:
    for k, a in blobs.items():
        b = a.tobytes()
        index[k] = {"dtype": str(a.dtype), "shape": list(a.shape), "offset": off, "length": len(b)}
        f.write(b)
        off += len(b)
json.dump({"N": N, "P": P, "blobs": index}, open(f"{OUT}/mha.json", "w"))
print("ok")
