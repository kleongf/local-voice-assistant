"""Stand-ins for the model processes, so the app can be tested without models.

They speak the same protocol as the real scripts in python/, and need nothing
but Python itself.
"""

import json
import os
import sys
import threading
from pathlib import Path
from typing import Any

_lock = threading.Lock()

# Lets a test check that nothing is left running.
with (Path(os.environ["ASSISTANT_DATA_DIR"]) / "pids").open("a") as _pids:
    _pids.write(f"{os.getpid()}\n")


def send(**message: Any) -> None:
    with _lock:
        print(json.dumps(message), flush=True)


def exit_when_stdin_closes() -> None:
    def wait() -> None:
        while sys.stdin.buffer.read(4096):
            pass
        os._exit(0)

    threading.Thread(target=wait, daemon=True).start()
