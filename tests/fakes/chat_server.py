"""A pretend chat model. Words in the message choose what it does."""

import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import common

TOKEN = os.environ["ASSISTANT_TOKEN"]
FORMATTED = (Path(__file__).parent / "formatted.md").read_text()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args: object) -> None:
        pass

    def write(self, line: str) -> None:
        self.wfile.write(f"{line}\n\n".encode())
        self.wfile.flush()

    def delta(self, finish: str | None = None, **delta: str) -> None:
        choice = {"index": 0, "finish_reason": finish, "delta": delta}
        self.write(f"data: {json.dumps({'choices': [choice]})}")

    def do_POST(self) -> None:
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self.send_error(401)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        try:
            self.answer(body)
        except (BrokenPipeError, ConnectionResetError):
            common.send(event="log", message="The app stopped the answer.")

    def answer(self, body: dict) -> None:
        messages = body["messages"]
        text = messages[-1]["content"]
        pause = 0.01
        finish = "stop"
        if text.startswith("Write a title of"):
            answer = "**Pretend title.**"
        elif "show formatting" in text:
            answer = FORMATTED
            pause = 0.002
        elif "show instructions" in text:
            answer = messages[0]["content"]
        elif "count messages" in text:
            answer = f"I can see {len(messages) - 1} messages."
        elif "answer slowly" in text:
            answer = " ".join(f"word{i}" for i in range(400))
            pause = 0.05
        elif "cut off" in text:
            answer, finish = "This answer is not", "length"
        elif "crash now" in text:
            self.delta(content="About to")
            os._exit(1)
        else:
            answer = f"You said: {text}"
        if "read slowly" in text:
            for done in range(0, 5000, 500):
                self.write(f": keepalive {done}/5000")
                time.sleep(0.15)
        if body["chat_template_kwargs"]["enable_thinking"]:
            for word in "First I look at the question. Then I answer it.".split():
                self.delta(reasoning=f"{word} ")
                time.sleep(0.02)
            self.delta(content="\n\n")
        for word in answer.split(" "):
            self.delta(content=f"{word} ")
            time.sleep(pause)
        self.delta(finish=finish)
        self.write("data: [DONE]")


def main() -> None:
    common.exit_when_stdin_closes()
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    common.send(event="listening", port=server.server_address[1])
    time.sleep(float(os.environ.get("FAKE_LOADING_SECONDS", "0")))
    if problem := os.environ.get("FAKE_CHAT_ERROR"):
        common.send(event="error", message=problem)
        os._exit(1)
    common.send(event="ready")
    server.serve_forever()


if __name__ == "__main__":
    main()
