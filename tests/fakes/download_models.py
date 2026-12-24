"""A pretend download. FAKE_DOWNLOAD picks how it goes."""

import os
import sys
import time
from pathlib import Path

import common


def main() -> None:
    mode = os.environ.get("FAKE_DOWNLOAD", "")
    folder = Path(os.environ["ASSISTANT_DATA_DIR"])
    marker = folder / "failed-once"
    if mode == "fails once" and not marker.exists():
        marker.touch()
        common.send(event="error", message="This disk has 1.2 GB of free space.")
        sys.exit(1)
    if mode == "waits halfway":
        common.send(event="progress", model="chat", done=10**9, total=2 * 10**9)
        common.send(event="progress", model="speech", done=5 * 10**8, total=10**9)
        while not (folder / "finish-download").exists():
            time.sleep(0.05)
    common.send(event="ready")


if __name__ == "__main__":
    main()
