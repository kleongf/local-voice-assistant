"""Milestone 1: do both models run well together on this Mac?

Starts the same two processes the app will use, puts them through a short
workout, and prints a report. Run it with:

    uv run python download_models.py
    uv run python check_models.py
"""

import ctypes
import json
import os
import platform
import re
import secrets
import statistics
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

HERE = Path(__file__).parent
ON_MAC = sys.platform == "darwin"
GB = 1024**3

# Decided before the first run, so the numbers cannot be talked into passing.
LIMITS = {
    "Memory used by both models": ("GB", "max", 11.0),
    "New swap written": ("GB", "max", 1.0),
    "Time to first word": ("s", "max", 3.0),
    "Answer speed": ("tokens/s", "min", 8.0),
    "Transcription, chat idle": ("s", "max", 2.0),
    "Transcription, chat busy": ("s", "max", 5.0),
    "Transcription word errors": ("%", "max", 25.0),
}

SPOKEN = (
    "Write a Python function that takes a list of numbers and returns the "
    "running average. Then explain why the time complexity is linear, and "
    "show me how to test it with an empty list."
)

PROMPTS = {
    "code": "Write a Python function that merges two sorted lists. Keep it short.",
    "question": "Why is the sky blue? Answer in three sentences.",
    "math": "Solve x^2 - 5x + 6 = 0 and show the steps. Use $$ for equations.",
}


class Process:
    def __init__(self, script: str, **env: str) -> None:
        self.log = tempfile.NamedTemporaryFile("w+", suffix=".log", delete=False)
        self.process = subprocess.Popen(
            [sys.executable, str(HERE / script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self.log,
            env={**os.environ, "HF_HUB_OFFLINE": "1", **env},
        )

    def read(self, *wanted: str) -> dict:
        while line := self.process.stdout.readline():
            message = json.loads(line)
            if message["event"] == "error":
                raise RuntimeError(message["message"])
            if message["event"] in wanted:
                return message
        raise RuntimeError(f"Process ended early. Log: {self.log.name}")

    def close(self) -> bool:
        """Close stdin, as a crashed app would. Return whether it exited."""
        self.process.stdin.close()
        try:
            self.process.wait(10)
            return True
        except subprocess.TimeoutExpired:
            self.process.kill()
            return False


class Chat:
    def __init__(self) -> None:
        self.token = secrets.token_hex(16)
        self.server = Process("chat_server.py", ASSISTANT_TOKEN=self.token)
        self.port = self.server.read("listening")["port"]

    def ask(self, content: str, *, stop_after: int | None = None, **options) -> dict:
        body = {
            "messages": [{"role": "user", "content": content}],
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": 0.7,
            "top_p": 0.8,
            "top_k": 20,
            "presence_penalty": 0.0,
            "max_tokens": 400,
            "chat_template_kwargs": {"enable_thinking": False},
            **options,
        }
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/v1/chat/completions",
            json.dumps(body).encode(),
            {"Authorization": f"Bearer {self.token}"},
        )
        started = time.perf_counter()
        times, text, thinking, usage = [], "", "", {}
        with urllib.request.urlopen(request, timeout=600) as response:
            for line in response:
                if not line.startswith(b"data: {"):
                    continue
                data = json.loads(line[6:])
                usage = data.get("usage") or usage
                for choice in data["choices"]:
                    delta = choice["delta"]
                    text += delta.get("content") or ""
                    thinking += delta.get("reasoning") or ""
                    if delta.get("content") or delta.get("reasoning"):
                        times.append(time.perf_counter())
                if stop_after and len(times) >= stop_after:
                    break
        speed = (len(times) - 1) / (times[-1] - times[0]) if len(times) > 2 else 0
        return {
            "text": text,
            "thinking": thinking,
            "first_word": times[0] - started if times else float("inf"),
            "speed": speed,
            "times": times,
            "usage": usage,
        }


class Speech:
    def __init__(self) -> None:
        self.process = Process("transcriber.py")

    def transcribe(self, samples: bytes) -> dict:
        stdin = self.process.process.stdin
        started = time.perf_counter()
        stdin.write(struct.pack("<I", len(samples) // 4) + samples)
        stdin.flush()
        result = self.process.read("result")
        if "error" in result:
            raise RuntimeError(result["error"])
        return {"text": result["text"], "delay": time.perf_counter() - started}


def memory_used(pid: int) -> float:
    """Memory in GB, counted the way Activity Monitor does, GPU included."""
    if not ON_MAC:
        status = Path(f"/proc/{pid}/status").read_text()
        return int(re.search(r"VmRSS:\s+(\d+)", status)[1]) / 1024**2
    # struct rusage_info_v0: a 16-byte id, then 64-bit counters.
    # ri_phys_footprint is the eighth counter.
    info = (ctypes.c_uint64 * 32)()
    libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
    if libproc.proc_pid_rusage(pid, 0, ctypes.byref(info)) != 0:
        raise OSError("Could not read memory use")
    return info[2 + 7] / GB


def swap_written() -> float:
    """Total GB written to swap since the Mac started."""
    if not ON_MAC:
        return 0.0
    output = subprocess.check_output(["vm_stat"], text=True)
    page = int(re.search(r"page size of (\d+)", output)[1])
    return int(re.search(r"Swapouts:\s+(\d+)", output)[1]) * page / GB


def speech_samples() -> tuple[bytes, float]:
    """Speak SPOKEN with the Mac's built-in voice, as 32-bit float samples."""
    import numpy as np

    if not ON_MAC:
        return np.random.randn(16_000 * 3).astype("<f4").tobytes(), 3.0
    with tempfile.TemporaryDirectory() as folder:
        spoken, converted = f"{folder}/a.aiff", f"{folder}/a.wav"
        subprocess.run(["say", "-o", spoken, SPOKEN], check=True)
        subprocess.run(
            ["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", spoken, converted],
            check=True,
        )  # fmt: skip
        with wave.open(converted) as file:
            frames = file.readframes(file.getnframes())
    samples = np.frombuffer(frames, "<i2").astype("<f4") / 32768
    return samples.tobytes(), len(samples) / 16_000


def word_errors(expected: str, heard: str) -> float:
    a, b = (re.findall(r"[a-z']+", t.lower()) for t in (expected, heard))
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            previous, row[j] = (
                row[j],
                min(row[j] + 1, row[j - 1] + 1, previous + (x != y)),
            )
    return 100 * row[-1] / len(a)


def main() -> None:
    results: dict[str, float] = {}
    details: dict[str, object] = {"system": platform.platform()}
    if ON_MAC:
        for name in ("machdep.cpu.brand_string", "hw.memsize"):
            details[name] = subprocess.check_output(
                ["sysctl", "-n", name], text=True
            ).strip()

    samples, duration = speech_samples()
    swap_before = swap_written()

    started = time.perf_counter()
    # Load one after the other, so their loading peaks do not add up.
    speech = Speech()
    speech.process.read("ready")
    chat = Chat()
    peak = 0.0
    finished = threading.Event()

    def watch_memory() -> None:
        nonlocal peak
        while not finished.wait(0.5):
            peak = max(
                peak,
                memory_used(chat.server.process.pid)
                + memory_used(speech.process.process.pid),
            )

    try:
        threading.Thread(target=watch_memory, daemon=True).start()
        chat.server.read("ready")
        details["seconds to load both"] = round(time.perf_counter() - started, 1)
        details["GB after loading"] = {
            "chat": round(memory_used(chat.server.process.pid), 2),
            "speech": round(memory_used(speech.process.process.pid), 2),
            "new swap": round(swap_written() - swap_before, 2),
        }

        print("Loaded. Asking questions...", flush=True)
        chat.ask("Say hello.", max_tokens=10)
        answers = {name: chat.ask(prompt) for name, prompt in PROMPTS.items()}
        results["Time to first word"] = max(a["first_word"] for a in answers.values())
        results["Answer speed"] = statistics.median(
            a["speed"] for a in answers.values()
        )
        details["answers"] = {name: a["text"] for name, a in answers.items()}

        print("Transcribing...", flush=True)
        idle = speech.transcribe(samples)
        details["recording seconds"] = round(duration, 1)
        details["transcript"] = idle["text"]
        results["Transcription, chat idle"] = idle["delay"]
        if ON_MAC:
            results["Transcription word errors"] = word_errors(SPOKEN, idle["text"])

        print("Doing both at once, with thinking on...", flush=True)
        long: dict = {}
        worker = threading.Thread(
            target=lambda: long.update(
                chat.ask(
                    "Explain how a hash table handles collisions, with code.",
                    max_tokens=700,
                    temperature=0.6,
                    top_p=0.95,
                    chat_template_kwargs={"enable_thinking": True},
                )
            )
        )
        worker.start()
        time.sleep(4 if ON_MAC else 0.2)
        results["Transcription, chat busy"] = speech.transcribe(samples)["delay"]
        worker.join()
        details["thinking arrives separately"] = bool(long["thinking"])
        times = long["times"]
        if len(times) > 200:
            details["speed, last 100 tokens of a long answer"] = round(
                99 / (times[-1] - times[-100]), 1
            )

        print("Stopping an answer, then a long conversation...", flush=True)
        chat.ask("Write a very long story.", max_tokens=2000, stop_after=5)
        details["first word after stopping an answer"] = round(
            chat.ask("Say hello.", max_tokens=5)["first_word"], 2
        )
        text = "The quick brown fox jumps over the lazy dog. " * (600 if ON_MAC else 5)
        long_chat = chat.ask(text + "\nHow many animals are named?", max_tokens=30)
        details["long conversation"] = {
            "prompt tokens": long_chat["usage"].get("prompt_tokens"),
            "first word (s)": round(long_chat["first_word"], 1),
        }
        time.sleep(1)
    finally:
        finished.set()
        closed = [chat.server.close(), speech.process.close()]
    details["both exit when the app goes away"] = all(closed)
    results["Memory used by both models"] = peak
    results["New swap written"] = swap_written() - swap_before

    print(json.dumps(details, indent=2, ensure_ascii=False))
    print()
    passed = all(closed)
    for name, value in results.items():
        unit, kind, limit = LIMITS[name]
        good = value <= limit if kind == "max" else value >= limit
        passed &= good
        bound = "at most" if kind == "max" else "at least"
        verdict = "PASS" if good else "FAIL"
        print(f"{verdict}  {name}: {value:.2f} {unit} (needs {bound} {limit:g})")
    print("\nRESULT:", "PASS" if passed else "FAIL")
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()
