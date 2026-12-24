"""Download both models, reporting progress as JSON lines on stdout.

Files go into the shared Hugging Face cache, so a model that is already on
this computer is not downloaded again.
"""

import sys
import threading
from pathlib import Path

import common


def folder_size(folder: Path) -> int:
    total = 0
    for file in folder.glob("*"):
        try:
            total += file.stat().st_size
        except FileNotFoundError:
            pass  # A partial file was renamed while we were looking.
    return total


def download(messages: object, kind: str) -> None:
    from fnmatch import fnmatch

    from huggingface_hub import HfApi, constants, snapshot_download
    from huggingface_hub.file_download import repo_folder_name

    model = common.MODELS[kind]
    repo, revision = model["repo"], model["revision"]
    info = HfApi().model_info(repo, revision=revision, files_metadata=True)
    total = sum(
        file.size or 0
        for file in info.siblings
        if any(fnmatch(file.rfilename, p) for p in common.DOWNLOAD_PATTERNS)
    )
    blobs = (
        Path(constants.HF_HUB_CACHE)
        / repo_folder_name(repo_id=repo, repo_type="model")
        / "blobs"
    )
    finished = threading.Event()

    def report() -> None:
        while not finished.wait(0.5):
            done = min(folder_size(blobs), total)
            common.send(messages, event="progress", model=kind, done=done, total=total)

    reporter = threading.Thread(target=report, daemon=True)
    reporter.start()
    try:
        path = snapshot_download(
            repo, revision=revision, allow_patterns=common.DOWNLOAD_PATTERNS
        )
    finally:
        finished.set()
        reporter.join()
    common.send(messages, event="progress", model=kind, done=total, total=total)
    common.send(messages, event="downloaded", model=kind, commit=Path(path).name)


def main() -> None:
    messages = common.claim_stdout()
    for kind in common.MODELS:
        try:
            common.model_path(kind)
            common.send(messages, event="downloaded", model=kind)
            continue
        except Exception:
            pass  # Not downloaded yet, or only partly.
        try:
            download(messages, kind)
        except Exception as error:
            common.send(messages, event="error", model=kind, message=str(error))
            sys.exit(1)
    common.send(messages, event="ready")


if __name__ == "__main__":
    main()
