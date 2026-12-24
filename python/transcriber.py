"""Turn recorded speech into text with Parakeet.

Reads recordings from stdin: a 4-byte little-endian sample count, then that
many 32-bit float samples at 16 kHz mono. Answers each with one JSON line.
Audio is only ever held in memory.
"""

import struct
import sys
import time
from typing import BinaryIO

import mlx.core as mx
import numpy as np
from parakeet_mlx import from_pretrained
from parakeet_mlx.audio import get_logmel

import common

SAMPLE_RATE = 16_000
MIN_SAMPLES = int(0.3 * SAMPLE_RATE)
MAX_SAMPLES = 125 * SAMPLE_RATE


def read_exactly(stream: BinaryIO, size: int) -> bytes | None:
    data = stream.read(size)
    return data if len(data) == size else None


def transcribe(model: object, samples: np.ndarray) -> str:
    if len(samples) < MIN_SAMPLES:
        return ""
    mel = get_logmel(mx.array(samples), model.preprocessor_config)
    text = model.generate(mel)[0].text.strip()
    # Hand the working memory back, because the chat model needs it more.
    mx.clear_cache()
    return text


def main() -> None:
    messages = common.claim_stdout()
    stdin = sys.stdin.buffer
    # Set before loading: the file holds 32-bit weights, which are halved in
    # size as they load, and the leftovers should not be kept.
    mx.set_cache_limit(common.MLX_CACHE_LIMIT)
    try:
        model = from_pretrained(common.model_path("speech"))
        if model.preprocessor_config.sample_rate != SAMPLE_RATE:
            raise ValueError("The speech model does not use 16 kHz audio.")
        # The first run compiles GPU code, so do it before the first recording.
        transcribe(model, np.zeros(SAMPLE_RATE, dtype=np.float32))
    except Exception as error:
        common.send(messages, event="error", message=str(error))
        sys.exit(1)
    common.send(messages, event="ready")

    while header := read_exactly(stdin, 4):
        (count,) = struct.unpack("<I", header)
        if count > MAX_SAMPLES:
            # The stream cannot be trusted after this, so stop reading it.
            common.send(messages, event="error", message="Recording is too long.")
            sys.exit(1)
        data = read_exactly(stdin, count * 4)
        if data is None:
            break
        started = time.perf_counter()
        try:
            text = transcribe(model, np.frombuffer(data, dtype="<f4"))
        except Exception as error:
            common.send(messages, event="result", error=str(error))
            continue
        seconds = round(time.perf_counter() - started, 3)
        common.send(messages, event="result", text=text, seconds=seconds)


if __name__ == "__main__":
    main()
