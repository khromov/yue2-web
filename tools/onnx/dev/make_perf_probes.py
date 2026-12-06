"""Micro-benchmark graphs for onnxruntime-web WebGPU: chains of MatMulNBits (8-bit) at small M,
the same with plain MatMul on f16/f32 weights, and a GQA decode over a long cache.
  uv run python dev/make_perf_probes.py OUT_DIR"""
import math
import sys

import numpy as np
import onnx
from onnx import TensorProto as TP, helper as oh, numpy_helper as nh

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[1]))
from common import quantize_sym  # noqa: E402

OUT = sys.argv[1]
rng = np.random.default_rng(0)
H, FF = 2048, 6144


def save(nodes, name, inputs, outputs, inits):
    g = oh.make_graph(nodes, name, inputs, outputs, inits)
    m = oh.make_model(g, opset_imports=[oh.make_opsetid("", 21), oh.make_opsetid("com.microsoft", 1)])
    m.ir_version = 10
    onnx.save(m, f"{OUT}/{name}.onnx", save_as_external_data=True, location=f"{name}.onnx.data",
              size_threshold=1024)


def chain(kind, reps=8, acc=0, block=32, bits=8):
    nodes, inits = [], []
    x = "a"
    dt = TP.FLOAT16 if kind.endswith("f16") else TP.FLOAT
    npdt = np.float16 if dt == TP.FLOAT16 else np.float32
    for i in range(reps):
        for (N, K) in [(FF, H), (H, FF)]:
            w = (rng.standard_normal((N, K)) * 0.02).astype(np.float32)
            y = f"y{i}_{N}"
            if kind.startswith("mmn"):
                q, s = quantize_sym(w, bits, block)
                inits += [nh.from_array(q, f"w{i}_{N}"), nh.from_array(s.reshape(-1).astype(npdt), f"s{i}_{N}")]
                nodes.append(oh.make_node("MatMulNBits", [x, f"w{i}_{N}", f"s{i}_{N}"], [y], domain="com.microsoft",
                                          K=K, N=N, bits=bits, block_size=block, accuracy_level=acc))
            else:
                inits.append(nh.from_array(w.T.astype(npdt), f"w{i}_{N}"))
                nodes.append(oh.make_node("MatMul", [x, f"w{i}_{N}"], [y]))
            x = y
    nodes.append(oh.make_node("Identity", [x], ["out"]))
    name = f"chain_{kind}" + (f"_acc{acc}" if acc else "") + (f"_b{block}" if block != 32 else "") + (f"_q{bits}" if bits != 8 else "")
    save(nodes, name, [oh.make_tensor_value_info("a", dt, ["M", H])],
         [oh.make_tensor_value_info("out", dt, ["M", H])], inits)


import os
WHICH = os.environ.get("WHICH", "all")
if WHICH in ("all", "mm"):
    chain("mmn8_f32")
    chain("mmn8_f16")
    chain("mmn8_f16", bits=4)
    chain("mmn8_f16", bits=4, acc=4)
    chain("mmn8_f16", acc=4)
    chain("mm_f16")

# GQA decode: 8 GQA ops in a chain sharing the input q, each on its own cache
NH, NKV, HD = 16, 8, 128
nodes, inputs, outputs = [], [oh.make_tensor_value_info("q", TP.FLOAT16, ["B", "S", NH * HD]),
                              oh.make_tensor_value_info("k", TP.FLOAT16, ["B", "S", NKV * HD]),
                              oh.make_tensor_value_info("v", TP.FLOAT16, ["B", "S", NKV * HD]),
                              oh.make_tensor_value_info("seqlens_k", TP.INT32, ["B"]),
                              oh.make_tensor_value_info("total_sequence_length", TP.INT32, [])], []
q = "q"
for i in range(8):
    inputs += [oh.make_tensor_value_info(f"pk{i}", TP.FLOAT16, ["B", NKV, "R", HD]),
               oh.make_tensor_value_info(f"pv{i}", TP.FLOAT16, ["B", NKV, "R", HD])]
    outputs += [oh.make_tensor_value_info(f"ck{i}", TP.FLOAT16, ["B", NKV, "R", HD]),
                oh.make_tensor_value_info(f"cv{i}", TP.FLOAT16, ["B", NKV, "R", HD])]
    nodes.append(oh.make_node("GroupQueryAttention", [q, "k", "v", f"pk{i}", f"pv{i}", "seqlens_k",
                                                      "total_sequence_length"], [f"o{i}", f"ck{i}", f"cv{i}"],
                              domain="com.microsoft", num_heads=NH, kv_num_heads=NKV, do_rotary=0,
                              scale=1 / math.sqrt(HD)))
    q = f"o{i}"
nodes.append(oh.make_node("Identity", [q], ["out"]))
outputs.insert(0, oh.make_tensor_value_info("out", TP.FLOAT16, ["B", "S", NH * HD]))
save(nodes, "gqa_chain", inputs, outputs, [])
print("ok")
