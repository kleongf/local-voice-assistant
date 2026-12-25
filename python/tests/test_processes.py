"""Run the real scripts with tiny random models, the way the app does."""

import json
import os
import struct
import subprocess
import sys
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import tiny_models

PYTHON = Path(__file__).parent.parent
TOKEN = "test-token"


@pytest.fixture(scope="session")
def models(tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("models")
    tiny_models.build_chat(folder / "chat")
    tiny_models.build_speech(folder / "speech")
    return folder


class Process:
    def __init__(self, script: str, models: Path) -> None:
        self.child = subprocess.Popen(
            [sys.executable, PYTHON / script],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env={
                **os.environ,
                "ASSISTANT_TOKEN": TOKEN,
                "ASSISTANT_CHAT_MODEL": str(models / "chat"),
                "ASSISTANT_SPEECH_MODEL": str(models / "speech"),
                "HF_HUB_OFFLINE": "1",
            },
        )

    def read(self) -> dict[str, Any]:
        line = self.child.stdout.readline()
        assert line, "The process ended without a message."
        return json.loads(line)

    def close(self) -> int:
        """Close stdin, as the system does when the app quits or crashes."""
        self.child.stdin.close()
        try:
            return self.child.wait(timeout=10)
        finally:
            self.child.kill()


@pytest.fixture(scope="module")
def chat(models: Path) -> Iterator[int]:
    """The port of a running chat server."""
    process = Process("chat_server.py", models)
    listening = process.read()
    assert listening["event"] == "listening"
    assert process.read() == {"event": "ready"}
    yield listening["port"]
    assert process.close() == 0


@pytest.fixture(scope="module")
def speech(models: Path) -> Iterator[Process]:
    process = Process("transcriber.py", models)
    assert process.read() == {"event": "ready"}
    yield process
    assert process.close() == 0


def ask(port: int, token: str = TOKEN, **options: Any) -> list[str]:
    body = {
        "messages": [{"role": "user", "content": "hello " * 200}],
        "stream": True,
        "stream_options": {"include_usage": True},
        "max_tokens": 5,
        "chat_template_kwargs": {"enable_thinking": False},
        # The end of the answer is as likely as any other token here.
        "logit_bias": {"256": -100},
        **options,
    }
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return [line.decode().strip() for line in response if line.strip()]


def chunks(lines: list[str]) -> list[dict[str, Any]]:
    return [json.loads(x[6:]) for x in lines if x.startswith("data: {")]


def test_streams_an_answer(chat: int) -> None:
    lines = ask(chat)
    assert lines[-1] == "data: [DONE]"
    deltas = [c["choices"][0] for c in chunks(lines) if c["choices"]]
    assert "".join(d["delta"].get("content") or "" for d in deltas)
    assert deltas[-1]["finish_reason"] == "length"
    # The app shows these as reading progress.
    assert any(line.startswith(": keepalive ") for line in lines)


def test_separates_thinking_from_the_answer(chat: int) -> None:
    lines = ask(chat, chat_template_kwargs={"enable_thinking": True})
    deltas = [c["choices"][0]["delta"] for c in chunks(lines) if c["choices"]]
    assert "".join(d.get("reasoning") or "" for d in deltas)
    assert not "".join(d.get("content") or "" for d in deltas)


def test_a_longer_chat_reuses_what_was_read(chat: int) -> None:
    question = {"role": "user", "content": "one two three " * 100}
    system = {"role": "system", "content": "Be brief."}
    title = {"role": "user", "content": "Write a title."}
    ask(chat, messages=[system, question])
    # The app asks for a title in between, which must not push the chat out.
    ask(chat, messages=[title])
    later = [system, question, {"role": "assistant", "content": "ok"}, title]
    usage = [c["usage"] for c in chunks(ask(chat, messages=later)) if c.get("usage")]
    assert usage[-1]["prompt_tokens_details"]["cached_tokens"] > 1000


def test_refuses_requests_without_the_token(chat: int) -> None:
    for path in ("/v1/chat/completions", "/v1/models"):
        with pytest.raises(urllib.error.HTTPError, match="401"):
            urllib.request.urlopen(f"http://127.0.0.1:{chat}{path}")
    with pytest.raises(urllib.error.HTTPError, match="401"):
        ask(chat, token="wrong")


def test_reports_how_long_a_tool_call_is_getting(chat: int) -> None:
    # Makes the model say only "<tool_call>", so everything after the first is
    # inside the call.
    lines = ask(chat, logit_bias={"260": 100})
    assert [x for x in lines if x.endswith("/0")][-1] == ": keepalive 5/0"


def test_hanging_up_stops_the_answer_quietly(models: Path) -> None:
    process = Process("chat_server.py", models)
    port = process.read()["port"]
    process.read()
    body = {
        "messages": [{"role": "user", "content": "hello"}],
        "stream": True,
        "max_tokens": 100_000,
        "logit_bias": {"256": -100},
    }
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        for _ in range(4):
            response.readline()
    # With the endless answer still going, this one would share its time.
    assert ask(port)[-1] == "data: [DONE]"
    assert process.close() == 0
    assert "Traceback" not in process.child.stderr.read().decode()


def send(process: Process, samples: np.ndarray) -> dict[str, Any]:
    process.child.stdin.write(struct.pack("<I", len(samples)))
    process.child.stdin.write(samples.astype("<f4").tobytes())
    process.child.stdin.flush()
    return process.read()


def test_transcribes_one_recording_after_another(speech: Process) -> None:
    noise = np.random.default_rng(0).normal(0, 0.1, 32_000)
    for _ in range(2):
        result = send(speech, noise)
        assert result["event"] == "result"
        assert isinstance(result["text"], str)


def test_a_very_short_recording_has_no_text(speech: Process) -> None:
    assert send(speech, np.zeros(100))["text"] == ""


@pytest.mark.parametrize("script", ["chat_server.py", "transcriber.py"])
def test_a_missing_model_is_reported(script: str, tmp_path: Path) -> None:
    process = Process(script, tmp_path)
    messages = [process.read()]
    if messages[0]["event"] == "listening":
        messages.append(process.read())
    assert messages[-1]["event"] == "error"
    assert messages[-1]["message"]
    assert process.child.wait(timeout=20) != 0
