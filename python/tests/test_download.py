"""Check the download without a network."""

import json
from types import SimpleNamespace

import pytest

import common
import download_models


@pytest.fixture
def messages(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    sent: list[dict] = []
    monkeypatch.setattr(common, "claim_stdout", lambda: None)
    monkeypatch.setattr(common, "send", lambda _out, **m: sent.append(m))
    monkeypatch.setattr(download_models, "is_downloaded", lambda _kind: False)
    monkeypatch.setattr(download_models, "download_size", lambda _kind: 1000)
    return sent


def test_reports_the_bar_that_is_further(
    messages: list[dict], monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = iter(range(1, 1000))
    monkeypatch.setattr(download_models.time, "monotonic", lambda: next(clock))

    def snapshot_download(_repo: str, tqdm_class: type, **_: object) -> None:
        files = tqdm_class(total=3, desc="Fetching 3 files")
        received = tqdm_class(total=1000, unit="B")
        written = tqdm_class(total=1000, unit="B")
        received.update(400)
        files.update(1)
        written.update(100)
        received.update(700)

    monkeypatch.setattr("huggingface_hub.snapshot_download", snapshot_download)
    download_models.main()
    done = [m["done"] for m in messages if m.get("model") == "chat"]
    assert done == [0, 400, 400, 1000, 1000]
    assert messages[-1] == {"event": "ready"}
    json.dumps(messages)


def test_a_full_disk_is_explained(
    messages: list[dict], monkeypatch: pytest.MonkeyPatch
) -> None:
    usage = SimpleNamespace(free=500_000_000)
    monkeypatch.setattr(download_models.shutil, "disk_usage", lambda _path: usage)
    with pytest.raises(SystemExit):
        download_models.main()
    assert "this disk has 0.5 GB" in messages[-1]["message"]
