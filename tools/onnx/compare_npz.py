"""Compare two reference outputs (reference.py) array by array: cosine and max abs difference.
  uv run python compare_npz.py a.npz b.npz"""
import sys

import numpy as np

a, b = np.load(sys.argv[1]), np.load(sys.argv[2])
for k in sorted(set(a.files) & set(b.files)):
    x, y = np.asarray(a[k], np.float64).ravel(), np.asarray(b[k], np.float64).ravel()
    if x.shape != y.shape:
        print(f"{k}: shapes differ {a[k].shape} vs {b[k].shape}")
        continue
    if x.size == 0:
        continue
    d = np.abs(x - y).max()
    n = np.sqrt((x @ x) * (y @ y))
    cos = x @ y / n if n else 1.0
    print(f"{k:16s} max abs diff {d:.3e}  cos {cos:.9f}  {'identical' if d == 0 else ''}")
