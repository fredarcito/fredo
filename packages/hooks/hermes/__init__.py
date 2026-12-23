"""Hermes on Fredo. The rules are those of the Claude Code hooks (packages/hooks):

- An approval waits in both places, and the first answer wins. Fredo never
  approves or denies by itself: with no answer, no robot or any error, Hermes
  goes on as if this plugin was not here.
- A turn that took a while leaves a card when it ends.

Installed by `fredo agents connect hermes` into ~/.hermes/plugins/fredo.
Env: FREDO_URL (hub), FREDO_LANG (en|es), FREDO_NOTIFY_MIN_MS (default 30000).
"""

from __future__ import annotations

import json
import logging
import os
import queue
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)

TEXTS = {
    "en": {"run": "Run?", "done": "Hermes is done"},
    "es": {"run": "¿Ejecutar?", "done": "Hermes terminó"},
}
MAX_TEXT = 4000
# This machine's hub: never through a proxy.
_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_sending: queue.SimpleQueue = queue.SimpleQueue()
_lock = threading.Lock()
_turns: dict[str, float] = {}
_asked: set[str] = set()
_language = ""
_ctx = None


def _post(path: str, body: dict, timeout: float = 5) -> dict:
    url = os.environ.get("FREDO_URL", "http://127.0.0.1:7777").rstrip("/")
    request = urllib.request.Request(url + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with _http.open(request, timeout=timeout) as response:
        return json.loads(response.read())


def _gone() -> bool:
    """Disconnected while Hermes runs: it would only forget the plugin when it restarts."""
    return not os.path.exists(__file__)


def _send() -> None:
    """One at a time and in order, away from the agent's thread."""
    while True:
        path, body = _sending.get()
        try:
            _post(path, body)
        except Exception as exc:  # no hub or no robot: nothing to tell
            logger.debug("Fredo: %s skipped (%s)", path, exc)


def _texts() -> dict:
    global _language
    if not _language:
        tag = os.environ.get("FREDO_LANG", "")
        if not tag:
            tags = (os.environ.get(name, "") for name in ("LC_ALL", "LC_MESSAGES", "LANG"))
            tag = next((t for t in tags if t and not re.match(r"(c|posix)(\.|$)", t, re.I)), "")
        if not tag and sys.platform == "darwin":
            try:
                out = subprocess.run(["defaults", "read", "-g", "AppleLanguages"], capture_output=True, text=True, timeout=1)
                tag = (re.findall(r"[A-Za-z][-\w]+", out.stdout) or [""])[0]
            except Exception:
                pass
        _language = "es" if tag.lower().startswith("es") else "en"
    return TEXTS[_language]


def _source(session: object) -> str:
    return f"hermes:{session or 'unknown'}"[:64]


# ── Approvals ───────────────────────────────────────────────────────────────

def _on_approval(command="", description="", session_key="", coalesced=False, **_) -> None:
    """Hermes queued an approval. Put the same one on Fredo."""
    if coalesced or not command or _gone():
        return
    from approval import gate

    with _lock:
        waiting = [a for a in gate.list_gateway_approvals(session_key)
                   if a.get("command") == command and a.get("request_id") not in _asked]
        if not waiting:
            return  # a prompt outside the queue: only its own terminal can answer
        request_id = waiting[-1]["request_id"]
        _asked.add(request_id)
    settled, finished = threading.Event(), threading.Event()
    ask_id = f"hm-{request_id}"

    def withdraw() -> None:
        # The question may still be on its way to the hub.
        for _ in range(10):
            if finished.is_set():
                return
            try:
                _post("/cancel", {"id": ask_id})
                return
            except urllib.error.HTTPError:
                time.sleep(0.3)
            except Exception:
                return

    def on_settle(_reason) -> None:
        settled.set()
        threading.Thread(target=withdraw, name="fredo-withdraw", daemon=True).start()

    def ask() -> None:
        try:
            if settled.is_set():
                return
            # Whole, never cut: the person approves what they read. The hub refuses
            # one that is too long, and then only Hermes asks. It waits with no
            # limit; the hub sends a space every 30 s to keep the connection.
            answer = _post("/ask", {
                "id": ask_id, "source": _source(session_key), "label": "Hermes", "title": _texts()["run"],
                "detail": f"{command}\n{description}" if description else command,
            }, timeout=90)
            approved = answer.get("approved")
            if approved is True:
                gate.resolve_gateway_approval(session_key, "once", request_id=request_id)
            elif approved is False:
                gate.resolve_gateway_approval(session_key, "deny", reason="Denied on Fredo.", request_id=request_id)
        except Exception as exc:
            logger.debug("Fredo: no decision (%s)", exc)
        finally:
            finished.set()
            with _lock:
                _asked.discard(request_id)

    if not gate.observe_gateway_settle(session_key, request_id, on_settle):
        with _lock:
            _asked.discard(request_id)
        return
    threading.Thread(target=ask, name="fredo-ask", daemon=True).start()


# ── Turns ───────────────────────────────────────────────────────────────────

def _project() -> str:
    try:
        path = (_ctx.session_cwd() or "").rstrip("/")
        return "" if path == os.path.expanduser("~") else os.path.basename(path)
    except Exception:
        return ""


def _plain(markdown: str) -> str:
    lines = (re.sub(r"^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)", "", line).strip() for line in markdown.split("\n"))
    text = re.sub(r"\s+", " ", re.sub(r"\*\*|__|`", "", " ".join(line for line in lines if line))).strip()
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT - 1] + "…"


def _status(session: str, state: str) -> None:
    _sending.put(("/status", {"state": state, "source": _source(session)}))


def _on_turn_start(session_id="", **_) -> None:
    if _gone() or _ctx.in_delegated_child():
        return  # a subagent's turn is not the end of what the person asked
    with _lock:
        _turns[session_id] = time.monotonic()
    _status(session_id, "thinking")


def _on_turn_done(session_id="", assistant_response="", **_) -> None:
    with _lock:
        started = _turns.pop(session_id, None)
    if started is None:
        return
    _status(session_id, "answering")
    try:
        least = float(os.environ.get("FREDO_NOTIFY_MIN_MS", "30000")) / 1000
    except ValueError:
        least = 30
    if time.monotonic() - started < least:
        return  # you were likely watching
    text = " · ".join(part for part in (_project(), _plain(str(assistant_response or ""))) if part)
    card = {"title": _texts()["done"], "source": _source(session_id)}
    _sending.put(("/show", {**card, "subtitle": text} if text else card))


def _on_session_end(session_id="", **_) -> None:
    """Also after an interrupted turn, which has no answer: Fredo stops thinking."""
    with _lock:
        started = _turns.pop(session_id, None)
    if started is not None:
        _status(session_id, "idle")


def register(ctx) -> None:
    global _ctx
    _ctx = ctx
    threading.Thread(target=_send, name="fredo-send", daemon=True).start()
    ctx.register_hook("pre_approval_request", _on_approval)
    ctx.register_hook("pre_llm_call", _on_turn_start)
    ctx.register_hook("post_llm_call", _on_turn_done)
    ctx.register_hook("on_session_end", _on_session_end)
