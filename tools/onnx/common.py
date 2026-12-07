"""Shared helpers of the YuE2 ONNX exporters: memory-mapped safetensors, block quantization,
and a small ONNX graph builder whose initializers are streamed to an external-data file as they
are made (a graph never holds more than one weight in memory)."""
from __future__ import annotations

import hashlib
import json
import math
import os
import struct
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto as TP
from onnx import helper as oh

# ---------------------------------------------------------------- safetensors (mmap, no torch)

_DT = {"BF16": np.uint16, "F16": np.float16, "F32": np.float32, "F64": np.float64, "I64": np.int64,
       "I32": np.int32, "U8": np.uint8}


class SafeTensors:
    """Read-only view of a .safetensors file; tensors come out as float32 numpy arrays."""

    def __init__(self, path: str | os.PathLike):
        self.path = str(path)
        with open(self.path, "rb") as f:
            n = struct.unpack("<Q", f.read(8))[0]
            self.header = json.loads(f.read(n))
        self.header.pop("__metadata__", None)
        self.base = 8 + n
        self.mm = np.memmap(self.path, dtype=np.uint8, mode="r")

    def names(self):
        return list(self.header)

    def __contains__(self, name):
        return name in self.header

    def shape(self, name):
        return tuple(self.header[name]["shape"])

    def raw(self, name) -> np.ndarray:
        h = self.header[name]
        a, b = h["data_offsets"]
        return self.mm[self.base + a:self.base + b].view(_DT[h["dtype"]]).reshape(h["shape"])

    def take(self, name, idx) -> np.ndarray:
        """Rows `idx` (any integer index array) of a tensor as float32, whatever its dtype."""
        h = self.header[name]
        r = self.raw(name)[idx]
        if h["dtype"] == "BF16":
            return (r.astype(np.uint32) << 16).view(np.float32)
        return np.asarray(r, dtype=np.float32)

    def f32(self, name, rows: slice | None = None) -> np.ndarray:
        h = self.header[name]
        r = self.raw(name)
        if rows is not None:
            r = r[rows]
        if h["dtype"] == "BF16":
            return (r.astype(np.uint32) << 16).view(np.float32)
        return np.asarray(r, dtype=np.float32)


def _to_f32(r: np.ndarray, dtype: str) -> np.ndarray:
    if dtype == "BF16":
        return (r.astype(np.uint32) << 16).view(np.float32)
    return np.asarray(r, dtype=np.float32)


class RemoteSafeTensors(SafeTensors):
    """The same reader over HTTP: the header and then only the tensors (or rows of a tensor) asked
    for, by Range requests, from a URL such as
    https://huggingface.co/<repo>/resolve/<revision>/model.safetensors (the redirect to the CDN is
    resolved once). Nothing is written to disk."""

    def __init__(self, url: str):
        import requests

        self.path = url
        self.sess = requests.Session()
        r = self.sess.get(url, headers={"Range": "bytes=0-7"}, allow_redirects=True, timeout=60)
        r.raise_for_status()
        self.url = r.url  # the signed CDN URL
        n = struct.unpack("<Q", r.content[:8])[0]
        self.header = json.loads(self._get(8, 8 + n))
        self.header.pop("__metadata__", None)
        self.base = 8 + n
        self.fetched = 0

    def _get(self, a: int, b: int) -> bytes:
        """Bytes [a, b), retried on transient failures."""
        for attempt in range(6):
            try:
                r = self.sess.get(self.url, headers={"Range": f"bytes={a}-{b - 1}"}, timeout=120)
                if r.status_code == 206 and len(r.content) == b - a:
                    self.fetched = getattr(self, "fetched", 0) + (b - a)
                    return r.content
                if r.status_code in (403, 410):  # the signed URL expired: resolve again
                    self.url = self.sess.get(self.path, headers={"Range": "bytes=0-0"}, timeout=60).url
            except Exception:  # noqa: BLE001 (network errors)
                pass
            import time
            time.sleep(1 + 2 * attempt)
        raise IOError(f"Range {a}-{b} of {self.path} failed")

    def raw(self, name) -> np.ndarray:
        h = self.header[name]
        a, b = h["data_offsets"]
        return np.frombuffer(self._get(self.base + a, self.base + b), dtype=_DT[h["dtype"]]).reshape(h["shape"])

    def _rows(self, name, r0: int, r1: int) -> np.ndarray:
        h = self.header[name]
        shape = h["shape"]
        row = int(np.prod(shape[1:])) * np.dtype(_DT[h["dtype"]]).itemsize
        a = self.base + h["data_offsets"][0]
        buf = self._get(a + r0 * row, a + r1 * row)
        return np.frombuffer(buf, dtype=_DT[h["dtype"]]).reshape([r1 - r0] + list(shape[1:]))

    def f32(self, name, rows: slice | None = None) -> np.ndarray:
        h = self.header[name]
        if rows is None:
            return _to_f32(self.raw(name), h["dtype"])
        r0, r1, step = rows.indices(h["shape"][0])
        assert step == 1
        return _to_f32(self._rows(name, r0, r1), h["dtype"])

    def take(self, name, idx) -> np.ndarray:
        h = self.header[name]
        idx = np.asarray(idx)
        out = np.empty((len(idx),) + tuple(h["shape"][1:]), np.float32)
        for i, r in enumerate(idx):
            out[i] = _to_f32(self._rows(name, int(r), int(r) + 1), h["dtype"])[0]
        return out


def open_safetensors(src: str) -> SafeTensors:
    """A local .safetensors path, or an http(s) URL read by Range requests."""
    return RemoteSafeTensors(src) if src.startswith(("http://", "https://")) else SafeTensors(src)


# ---------------------------------------------------------------- quantization (MatMulNBits layout)

def quantize_sym(w: np.ndarray, bits: int, block: int = 32, scale_dtype=np.float32):
    """Symmetric round-to-nearest block quantization of w [N, K] along K, as MatMulNBits and
    GatherBlockQuantized read it without zero points (implicit zero point 2^(bits-1)).
    The scales are rounded to `scale_dtype` (the dtype they are stored in) BEFORE the weights are
    quantized against them, so the stored codes match the stored scales.
    Returns (packed uint8 [N, K/block, block*bits/8], scales float32 [N, K/block], exactly
    representable in scale_dtype)."""
    N, K = w.shape
    assert K % block == 0, (K, block)
    nb = K // block
    wb = w.reshape(N, nb, block).astype(np.float32)
    qmax = (1 << (bits - 1)) - 1  # 127 / 7
    amax = np.abs(wb).max(-1)
    scale = (amax / qmax).astype(scale_dtype).astype(np.float32)
    # a block whose scale rounds to 0 (all zeros, or below the dtype's range) quantizes to 0 anyway
    scale = np.where(scale == 0, 1.0, scale).astype(np.float32)
    q = np.clip(np.rint(wb / scale[..., None]), -qmax, qmax).astype(np.int32) + (1 << (bits - 1))
    q = q.astype(np.uint8)
    if bits == 8:
        return q, scale
    if bits == 4:
        return (q[..., 0::2] | (q[..., 1::2] << 4)).astype(np.uint8), scale
    raise ValueError(bits)


def dequantize_sym(packed: np.ndarray, scale: np.ndarray, bits: int, block: int = 32) -> np.ndarray:
    if bits == 4:
        q = np.stack([packed & 15, packed >> 4], -1).reshape(packed.shape[0], packed.shape[1], block)
    else:
        q = packed
    return ((q.astype(np.float32) - (1 << (bits - 1))) * scale[..., None]).reshape(packed.shape[0], -1)


# ---------------------------------------------------------------- graph builder

def vi(name, dtype, shape):
    return oh.make_tensor_value_info(name, dtype, shape)


_NP2TP = {np.dtype(np.float32): TP.FLOAT, np.dtype(np.float16): TP.FLOAT16, np.dtype(np.uint8): TP.UINT8,
          np.dtype(np.int64): TP.INT64, np.dtype(np.int32): TP.INT32}


class Graph:
    """Nodes plus initializers written straight to `<name>.onnx.data` (64-byte aligned)."""

    def __init__(self, out_dir: Path, name: str):
        self.out_dir = Path(out_dir)
        self.name = name
        self.nodes, self.inits, self.inputs, self.outputs = [], [], [], []
        self.n = 0
        self.data_name = f"{name}.onnx.data"
        self.data = open(self.out_dir / self.data_name, "wb")
        self.offset = 0
        self.small_cache = {}

    def t(self, prefix="t"):
        self.n += 1
        return f"{prefix}_{self.n}"

    def init(self, name, arr: np.ndarray):
        arr = np.ascontiguousarray(arr)
        raw = arr.tobytes()
        t = TP()
        t.name = name
        t.data_type = _NP2TP[arr.dtype]
        t.dims.extend(arr.shape)
        if len(raw) < 4096:
            t.raw_data = raw
        else:
            pad = (-self.offset) % 64
            if pad:
                self.data.write(b"\0" * pad)
                self.offset += pad
            self.data.write(raw)
            t.data_location = TP.EXTERNAL
            for k, v in (("location", self.data_name), ("offset", str(self.offset)), ("length", str(len(raw)))):
                e = t.external_data.add()
                e.key, e.value = k, v
            self.offset += len(raw)
        self.inits.append(t)
        return name

    def const_i64(self, vals):
        key = ("i64", tuple(vals) if isinstance(vals, (list, tuple)) else vals)
        if key not in self.small_cache:
            self.small_cache[key] = self.init(self.t("c"), np.array(vals, dtype=np.int64))
        return self.small_cache[key]

    def node(self, op, ins, outs=None, domain="", **attrs):
        if outs is None:
            outs = [self.t(op)]
        elif isinstance(outs, int):
            outs = [self.t(op) for _ in range(outs)]
        self.nodes.append(oh.make_node(op, ins, outs, name=self.t("n_" + op), domain=domain, **attrs))
        return outs[0] if len(outs) == 1 else outs

    def save(self, opset=21):
        self.data.close()
        graph = oh.make_graph(self.nodes, self.name, self.inputs, self.outputs, self.inits)
        model = oh.make_model(graph, opset_imports=[oh.make_opsetid("", opset), oh.make_opsetid("com.microsoft", 1)],
                              producer_name="yue2-web tools/onnx")
        model.ir_version = 10
        path = self.out_dir / f"{self.name}.onnx"
        onnx.save(model, str(path))
        if self.offset == 0:
            (self.out_dir / self.data_name).unlink()
        return path


def file_info(path: Path) -> dict:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 24), b""):
            h.update(chunk)
    return {"path": path.name, "size": path.stat().st_size, "sha256": h.hexdigest()}


def rope_tables(head_dim: int, theta: float, max_pos: int):
    """cos/sin [max_pos, head_dim/2] in float32, computed in float64 (rotate-half / NEOX)."""
    inv = 1.0 / (theta ** (np.arange(0, head_dim, 2, dtype=np.float64) / head_dim))
    ang = np.arange(max_pos, dtype=np.float64)[:, None] * inv[None]
    return np.cos(ang).astype(np.float32), np.sin(ang).astype(np.float32)


def timestep_features(t: float, dim: int = 256) -> np.ndarray:
    """TimestepEmbedder's sinusoid, cosine half first, in float32 as torch computes it."""
    half = dim // 2
    f = np.exp(np.float32(-math.log(10000)) * np.arange(half, dtype=np.float32) / np.float32(half)).astype(np.float32)
    a = (np.float32(t) * f).astype(np.float32)
    return np.concatenate([np.cos(a), np.sin(a)]).astype(np.float32)


def frame_pos_embed(n: int, hidden: int) -> np.ndarray:
    """AudioPositionEmbedding's table rows 0..n-1 (sin at even, cos at odd channels), float32."""
    pe = np.zeros((n, hidden), np.float32)
    pos = np.arange(n, dtype=np.float32)[:, None]
    div = np.exp(np.arange(0, hidden, 2, dtype=np.float32) * np.float32(-math.log(10000.0) / hidden)).astype(np.float32)
    a = (pos * div).astype(np.float32)
    pe[:, 0::2] = np.sin(a)
    pe[:, 1::2] = np.cos(a)
    return pe
