"""Upload the export mirror to Hugging Face (resumable) and print each repo's commit.

  uv run python upload_hf.py --owner skhromov --root ~/yue2-models/onnx-placeholder [--repos A,B,...]

Each folder <root>/<repo>/ is uploaded as the public model repo <owner>/<repo>, exactly as it is
(model card, licence and attribution files, graphs, manifests). Re-running resumes an interrupted
upload; files already on the Hub are skipped.

--sync "message": instead, one commit per repo that adds the files that differ from the Hub (by
sha256 for LFS files, by git blob id for the others) and deletes the Hub's files that are no longer
in the folder (a re-export that renamed graphs). --dry-run prints the plan.
"""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

from huggingface_hub import CommitOperationAdd, CommitOperationDelete, HfApi

REPOS = ["YuE2-3B-ONNX-WebGPU", "YuE2-RS-FTW-4.6B-ONNX-WebGPU", "YuE2-Decoders-ONNX-WebGPU"]


def _local_files(folder: Path):
    return {p.relative_to(folder).as_posix(): p for p in sorted(folder.rglob("*"))
            if p.is_file() and not any(x.startswith(".") for x in p.relative_to(folder).parts)}


def _same(path: Path, sibling) -> bool:
    size = path.stat().st_size
    if sibling.lfs:
        if sibling.lfs.size != size:
            return False
        h = hashlib.sha256()
        with open(path, "rb") as f:
            while chunk := f.read(1 << 24):
                h.update(chunk)
        return h.hexdigest() == sibling.lfs.sha256
    data = path.read_bytes()
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest() == sibling.blob_id


def sync(api: HfApi, repo_id: str, folder: Path, message: str, dry_run: bool):
    remote = {s.rfilename: s for s in api.model_info(repo_id, files_metadata=True).siblings}
    local = _local_files(folder)
    adds = [f for f, p in local.items() if f not in remote or not _same(p, remote[f])]
    dels = [f for f in remote if f not in local and not f.startswith(".")]
    size = sum(local[f].stat().st_size for f in adds)
    print(f"{repo_id}: add/update {len(adds)} files ({size} bytes), delete {len(dels)}", flush=True)
    print("  add:", adds[:6], "..." if len(adds) > 6 else "")
    print("  delete:", dels[:6], "..." if len(dels) > 6 else "")
    if dry_run or not (adds or dels):
        return
    ops = [CommitOperationAdd(f, str(local[f])) for f in adds] + [CommitOperationDelete(f) for f in dels]
    c = api.create_commit(repo_id, ops, commit_message=message, repo_type="model")
    print(f"{repo_id} commit {c.oid}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--owner", required=True)
    ap.add_argument("--root", required=True)
    ap.add_argument("--repos", default=",".join(REPOS))
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--sync", default="", metavar="MESSAGE", help="one commit: changed files in, removed files out")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    api = HfApi()
    root = Path(args.root).expanduser()
    for repo in args.repos.split(","):
        repo_id = f"{args.owner}/{repo}"
        if args.sync or args.dry_run:
            sync(api, repo_id, root / repo, args.sync or "sync", args.dry_run)
            continue
        api.create_repo(repo_id, repo_type="model", private=False, exist_ok=True)
        api.upload_large_folder(repo_id=repo_id, folder_path=str(root / repo), repo_type="model",
                                num_workers=args.workers, ignore_patterns=[".*", ".cache/**", "**/.DS_Store"])
        info = api.model_info(repo_id, files_metadata=True)
        size = sum(s.size or 0 for s in info.siblings)
        print(f"{repo_id} commit {info.sha} files {len(info.siblings)} bytes {size}", flush=True)


if __name__ == "__main__":
    main()
