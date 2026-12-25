"""A pretend chat model. Words in the message choose what it does."""

import json
import os
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import common

TOKEN = os.environ["ASSISTANT_TOKEN"]
NOTES = "# Trip notes\n\n- Pack the tent\n- [ ] Walk $3 \\times 5$ km\n"
PAGE = """<!doctype html><button onclick="n.textContent = 'Clicked 1'">Count</button>
<p id="n"></p><p id="log"></p>
<button onclick="location.href = 'https://example.com/?secret'">Leave</button><script>
fetch("https://example.com/").catch(() => {
  try { parent.document.title; } catch { log.textContent = "Blocked: internet, app"; }
});
</script>"""
TOOL_CALLS = {
    "make notes": ("write_file", {"name": "notes.md", "content": NOTES}),
    "change notes": (
        "edit_file", {"name": "notes.md", "old_text": "tent", "new_text": "canoe"}
    ),
    "make a page": ("write_file", {"name": "counter.html", "content": PAGE}),
}  # fmt: skip
# What it does in a project, one call for each answer it gets.
PROJECT_CALLS = {
    "fix the greeting": [
        ("read_file", {"path": "hello.txt"}),
        ("edit_file", {"path": "hello.txt", "old_text": "Helo", "new_text": "Hello"}),
        ("run_command", {"command": "cat hello.txt", "destructive": False}),
    ],
    "clean up": [
        ("run_command", {"command": "ls", "destructive": False}),
        ("run_command", {"command": "rm hello.txt", "destructive": True}),
    ],
    "write the report": [
        ("run_command", {"command": "node report.js", "destructive": False}),
    ],
    "count the lines": [
        ("write_file", {"name": "notes.md", "content": "one\ntwo\n"}),
        ("run_command", {"command": "wc -l notes.md", "destructive": False}),
        ("run_command", {"command": "echo three >> notes.md; echo hi > new.txt",
                         "destructive": False}),
    ],
    "look up the tides": [
        ("web_search", {"query": "harbour tides"}),
        ("read_page", {"url": "FIRST RESULT", "looking_for": "highest tide"}),
    ],
    "look it up and list": [
        ("web_search", {"query": "harbour tides"}),
        ("run_command", {"command": "ls", "destructive": False}),
    ],
    "just change it": [
        ("edit_file", {"path": "hello.txt", "old_text": "Helo", "new_text": "Hello"}),
    ],
}  # fmt: skip
FORMATTED = (Path(__file__).parent / "formatted.md").read_text()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args: object) -> None:
        pass

    def write(self, line: str) -> None:
        self.wfile.write(f"{line}\n\n".encode())
        self.wfile.flush()

    def delta(self, finish: str | None = None, **delta: object) -> None:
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
        asked = max(i for i, m in enumerate(messages) if m["role"] == "user")
        tools = [tool["function"]["name"] for tool in body.get("tools") or []]
        did_project_call = False
        if "run_command" in tools:
            question = messages[asked]["content"]
            calls = next((c for words, c in PROJECT_CALLS.items() if words in question), [])
            did_project_call = bool(calls)
            done = sum(m["role"] == "tool" for m in messages[asked:])
            if done < len(calls):
                name, arguments = calls[done]
                if arguments.get("url") == "FIRST RESULT":
                    found = re.search(r"http\S+", text)
                    arguments = arguments | {"url": found[0] if found else "example.com"}
                function = {"name": name, "arguments": json.dumps(arguments)}
                self.delta("tool_calls", tool_calls=[{"id": "call", "function": function}])
                self.write("data: [DONE]")
                return
        call = next((c for words, c in TOOL_CALLS.items() if words in text), None)
        if messages[-1]["role"] == "tool":
            answer = "I am done." if did_project_call or "search_files" in tools else "The file is ready."
        elif call and body.get("tools"):
            for written in range(1, 2000 if "slowly" in text else 40):
                self.write(f": keepalive {written}/0")
                time.sleep(0.02)
            name, arguments = call
            function = {"name": name, "arguments": json.dumps(arguments)}
            self.delta("tool_calls", tool_calls=[{"id": "call", "function": function}])
            self.write("data: [DONE]")
            return
        elif text.startswith("Write a title of"):
            answer = "**Pretend title.**"
        elif text.startswith("Summarize this whole conversation"):
            answer = "- The user is called Ada."
            pause = 0.3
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
        words = sum(len(m["content"].split()) for m in messages)
        usage = {"prompt_tokens": words, "completion_tokens": len(answer.split())}
        self.write(f"data: {json.dumps({'choices': [], 'usage': usage})}")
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
