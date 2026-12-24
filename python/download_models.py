"""Download both models, reporting progress as JSON lines on stdout.

Files go into the shared Hugging Face cache, so a model that is already on
this computer is not downloaded again.
"""

import shutil
import sys
import threading
import time
from fnmatch import fnmatch
from pathlib import Path
from typing import Any

from tqdm import tqdm

import common

SPARE_BYTES = 1_000_000_000


def progress_class(messages: object, kind: str, total: int) -> type[tqdm]:
    """Make a progress bar that reports to the app instead of drawing itself.

    huggingface_hub counts received bytes on one bar and written bytes on
    another. Downloads that go through Xet write in big jumps, and plain
    downloads never touch the first bar, so report whichever is further.
    """
    lock = threading.Lock()
    counts: dict[int, int] = {}
    last = 0.0

    class Progress(tqdm):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            self.counts_bytes = kwargs.get("unit") == "B"
            super().__init__(*args, **{**kwargs, "disable": True})

        def update(self, n: float | None = 1) -> None:
            nonlocal last
            if not self.counts_bytes:
                return
            with lock:
                counts[id(self)] = counts.get(id(self), 0) + int(n or 0)
                now = time.monotonic()
                if now - last < 0.25:
                    return
                last = now
                done = min(max(counts.values()), total)
                common.send(
                    messages, event="progress", model=kind, done=done, total=total
                )

    return Progress


def download_size(kind: str) -> int:
    from huggingface_hub import HfApi

    model = common.MODELS[kind]
    info = HfApi().model_info(
        model["repo"], revision=model["revision"], files_metadata=True
    )
    return sum(
        file.size or 0
        for file in info.siblings
        if any(fnmatch(file.rfilename, p) for p in common.DOWNLOAD_PATTERNS)
    )


def check_space(needed: int) -> None:
    from huggingface_hub import constants

    folder = Path(constants.HF_HUB_CACHE)
    folder.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(folder).free
    if free < needed + SPARE_BYTES:
        raise RuntimeError(
            f"The models need {(needed + SPARE_BYTES) / 1e9:.1f} GB of free space, "
            f"and this disk has {free / 1e9:.1f} GB."
        )


def is_downloaded(kind: str) -> bool:
    try:
        common.model_path(kind)
    except Exception:
        return False  # Not downloaded yet, or only partly.
    return True


def main() -> None:
    from huggingface_hub import snapshot_download

    messages = common.claim_stdout()
    missing = [kind for kind in common.MODELS if not is_downloaded(kind)]
    try:
        sizes = {kind: download_size(kind) for kind in missing}
        # Both sizes first, so that the total does not change halfway.
        for kind, total in sizes.items():
            common.send(messages, event="progress", model=kind, done=0, total=total)
        if sizes:
            check_space(sum(sizes.values()))
        for kind, total in sizes.items():
            snapshot_download(
                common.MODELS[kind]["repo"],
                revision=common.MODELS[kind]["revision"],
                allow_patterns=common.DOWNLOAD_PATTERNS,
                tqdm_class=progress_class(messages, kind, total),
            )
            common.send(messages, event="progress", model=kind, done=total, total=total)
    except Exception as error:
        common.send(messages, event="error", message=str(error))
        sys.exit(1)
    common.send(messages, event="ready")


if __name__ == "__main__":
    main()
