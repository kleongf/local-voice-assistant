"""Shared plumbing for the processes that the desktop app starts.

Each process reports to the app with one JSON object per line on stdout, and
exits as soon as the app closes its end of stdin.
"""

import json
import os
import sys
from pathlib import Path
from typing import Any, TextIO

MODELS: dict[str, dict[str, str]] = json.loads(
    (Path(__file__).parent / "models.json").read_text()
)

# MLX keeps freed memory for reuse. On a 16 GB Mac, other apps need it more.
MLX_CACHE_LIMIT = 256 * 1024**2

DOWNLOAD_PATTERNS = ["*.json", "*.jinja", "*.safetensors", "*.txt", "*.model"]


def claim_stdout() -> TextIO:
    """Keep stdout for our messages and send everything else to stderr.

    Libraries print warnings and progress bars. Those would corrupt the
    message stream, so file descriptor 1 is pointed at stderr.
    """
    messages = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return messages


def send(stream: TextIO, **message: Any) -> None:
    stream.write(json.dumps(message) + "\n")
    stream.flush()


def model_path(kind: str) -> str:
    """Return the local folder of a model that is already downloaded.

    An environment variable can point to another folder, which the tests use.
    """
    override = os.environ.get(f"ASSISTANT_{kind.upper()}_MODEL")
    if override:
        return override

    from huggingface_hub import snapshot_download

    model = MODELS[kind]
    return snapshot_download(
        model["repo"],
        revision=model["revision"],
        allow_patterns=DOWNLOAD_PATTERNS,
        local_files_only=True,
    )
