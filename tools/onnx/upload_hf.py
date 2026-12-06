"""Upload the export mirror to Hugging Face (resumable) and print each repo's commit.

  uv run python upload_hf.py --owner skhromov --root ~/yue2-models/onnx-placeholder [--repos A,B,...]

Each folder <root>/<repo>/ is uploaded as the public model repo <owner>/<repo>, exactly as it is
(model card, licence and attribution files, graphs, manifests). Re-running resumes an interrupted
upload; files already on the Hub are skipped.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from huggingface_hub import HfApi

REPOS = ["YuE2-3B-ONNX-WebGPU", "YuE2-RS-FTW-4.6B-ONNX-WebGPU", "YuE2-Decoders-ONNX-WebGPU"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--owner", required=True)
    ap.add_argument("--root", required=True)
    ap.add_argument("--repos", default=",".join(REPOS))
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()
    api = HfApi()
    root = Path(args.root).expanduser()
    for repo in args.repos.split(","):
        repo_id = f"{args.owner}/{repo}"
        api.create_repo(repo_id, repo_type="model", private=False, exist_ok=True)
        api.upload_large_folder(repo_id=repo_id, folder_path=str(root / repo), repo_type="model",
                                num_workers=args.workers, ignore_patterns=[".*", ".cache/**", "**/.DS_Store"])
        info = api.model_info(repo_id, files_metadata=True)
        size = sum(s.size or 0 for s in info.siblings)
        print(f"{repo_id} commit {info.sha} files {len(info.siblings)} bytes {size}", flush=True)


if __name__ == "__main__":
    main()
