"""A pretend speech model. It says whether the recording had any sound."""

import array
import os
import struct
import sys
import time

import common


def main() -> None:
    stdin = sys.stdin.buffer
    common.send(event="ready")
    while len(header := stdin.read(4)) == 4:
        (count,) = struct.unpack("<I", header)
        samples = array.array("f", stdin.read(count * 4))
        time.sleep(float(os.environ.get("FAKE_TRANSCRIBING_SECONDS", "0.1")))
        loudest = max((abs(sample) for sample in samples), default=0)
        text = "words from the microphone" if loudest > 0.01 else ""
        common.send(event="result", text=text, seconds=count / 16_000)


if __name__ == "__main__":
    main()
