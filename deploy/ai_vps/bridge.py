"""Private adapter. systemd owns the AF_UNIX listener; no TCP listening socket."""
import hmac
import http.client
import http.server
import json
import math
import os
import re
import select
import socket
import socketserver
import threading
import time

QWEN = "qwen3:0.6b"
BGE = "bge-m3"
BGE_DIGEST = "7907646426070047a77226ac3e684fbbe8410524f7b4a74d02837e43f2146bab"
SOCKET_PATH = "/opt/comm-pr-auto/hybrid-ai/socket/vps.sock"
PORT = 11438
BODY_LIMIT = 400_000
TIMEOUT = 14.8
KEEP_ALIVE = -1
CONTEXT = 1536
MAX_GENERATED = 90
CPU = dict(use_mmap=True, num_thread=2, num_batch=64)


class Rejected(Exception):
    def __init__(self, code="LOCAL_INVALID_REQUEST", status=400):
        self.code, self.status = code, status


def valid_text(value):
    return isinstance(value, str) and bool(value.strip()) and len(value.encode("utf-16-le")) <= 24_000


def valid_schema(schema):
    if not isinstance(schema, dict) or schema.get("type") != "object":
        return False
    if set(schema) != {"type", "properties", "required", "additionalProperties"}:
        return False
    fields = schema["properties"]
    if not isinstance(fields, dict) or not 1 <= len(fields) <= 10:
        return False
    required = schema["required"]
    if not isinstance(required, list) or len(required) != len(fields):
        return False
    if not all(isinstance(k, str) and k in fields for k in required):
        return False
    if set(required) != set(fields) or schema["additionalProperties"] is not False:
        return False
    for name, spec in fields.items():
        if not re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{0,47}", name) or not isinstance(spec, dict):
            return False
        if spec == {"type": "boolean"}:
            continue
        if spec.get("type") != "string" or set(spec) != {"type", "enum"}:
            return False
        choices = spec["enum"]
        if not isinstance(choices, list) or not 1 <= len(choices) <= 100:
            return False
        if not all(isinstance(x, str) and 0 < len(x) <= 128 for x in choices):
            return False
    return True


def payload(path, value):
    if not isinstance(value, dict):
        raise Rejected()
    if path == "/embed" and set(value) == {"texts"}:
        texts = value["texts"]
        if isinstance(texts, list) and 1 <= len(texts) <= 8 and all(map(valid_text, texts)):
            return dict(model=BGE, input=texts, truncate=False, keep_alive=KEEP_ALIVE,
                        options=dict(CPU, num_ctx=1024, num_batch=512))
    if path == "/generate" and set(value) == {"prompt", "schema"}:
        if valid_text(value["prompt"]) and len(value["prompt"].encode()) <= 5000 and valid_schema(value["schema"]):
            return dict(model=QWEN, prompt=value["prompt"], format=value["schema"],
                        think=False, stream=False, truncate=False, shift=False, keep_alive=KEEP_ALIVE,
                        options=dict(**CPU, temperature=0, num_ctx=CONTEXT, num_predict=MAX_GENERATED))
    raise Rejected()


def invalid():
    raise Rejected("LOCAL_INVALID_RESPONSE", 502)


def inventory(data):
    models = data.get("models")
    if not isinstance(models, list) or not all(isinstance(m, dict) for m in models):
        invalid()
    return [
        {"name": QWEN, "ready": any(m.get("name") == QWEN for m in models)},
        {"name": BGE, "ready": any(m.get("name") in (BGE, BGE + ":latest") and
                                   m.get("digest") == BGE_DIGEST for m in models)},
    ]


def filtered(req, data):
    model = req["model"]
    if data.get("model") != model:
        invalid()
    if model == BGE:
        vectors = data.get("embeddings")
        if not isinstance(vectors, list) or len(vectors) != len(req["input"]):
            invalid()
        for v in vectors:
            if not isinstance(v, list) or len(v) != 1024 or not any(v):
                invalid()
            if not all(type(x) in (float, int) and math.isfinite(x) for x in v):
                invalid()
        return dict(model=model, embeddings=vectors)
    # Reject missing accounting, context saturation and incomplete generations.
    count = data.get("prompt_eval_count")
    if type(count) is not int or not 0 < count < CONTEXT - MAX_GENERATED:
        invalid()
    raw = data.get("response")
    if data.get("done") is not True or data.get("done_reason") != "stop" or not isinstance(raw, str):
        invalid()
    answer = json.loads(raw)
    fields = req["format"]["properties"]
    if not isinstance(answer, dict) or set(fields) != set(answer):
        invalid()
    for key, spec in fields.items():
        if spec["type"] == "boolean":
            if type(answer[key]) is not bool:
                invalid()
        elif answer[key] not in spec["enum"]:
            invalid()
    return dict(model=model, response=raw)


def call(peer, path, deadline, body=None):
    # Pin all destinations locally. http.client does not follow redirects or read proxy settings.
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError()
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=remaining)
    conn.connect()
    upstream = conn.sock
    finished = threading.Event()

    def watch_client():
        while not finished.wait(0.1):
            if time.monotonic() >= deadline or select.select([peer], [], [], 0)[0]:
                try:
                    upstream.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                return

    watcher = threading.Thread(target=watch_client, daemon=True)
    watcher.start()
    try:
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
        conn.request("GET" if body is None else "POST", "/api/" + path, data,
                     {"Content-Type": "application/json", "Connection": "close"})
        with conn.getresponse() as resp:
            if resp.status != 200:
                code = {404: "LOCAL_MODEL_MISSING", 429: "LOCAL_BUSY", 503: "LOCAL_BUSY"}
                raise Rejected(code.get(resp.status, "LOCAL_INFERENCE_ERROR"), 502)
            block = resp.read(1_000_001)
            if len(block) > 1_000_000:
                invalid()
            value = json.loads(block)
            if not isinstance(value, dict):
                invalid()
            return value
    finally:
        finished.set()
        conn.close()
        if time.monotonic() >= deadline:
            raise TimeoutError()


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 3

    def log_message(self, *args):
        pass  # No logging of request paths, client input, headers, or model outputs.

    def reply(self, status, data):
        raw = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw)

    def get_payload(self):
        sizes = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or len(sizes) != 1 or not re.fullmatch("[0-9]{1,9}", sizes[0]):
            raise Rejected()
        size = int(sizes[0])
        if size > BODY_LIMIT:
            raise Rejected(status=413)
        try:
            return payload(self.path, json.loads(self.rfile.read(size)))
        except (ValueError, RecursionError, UnicodeError):
            raise Rejected() from None

    def dispatch(self):
        auth = self.headers.get_all("Authorization", [])
        if len(auth) != 1 or not hmac.compare_digest(auth[0].encode(), self.server.auth):
            raise Rejected("LOCAL_UNAUTHORIZED", 401)
        if self.command == "GET" and self.path == "/status":
            models = inventory(call(self.connection, "tags", time.monotonic() + 2.6))
            return {"models": models}
        if self.command != "POST" or self.path not in ("/embed", "/generate"):
            raise Rejected(status=404)
        req = self.get_payload()
        if not self.server.slot.acquire(blocking=False):
            raise Rejected("LOCAL_BUSY", 429)
        try:
            deadline = time.monotonic() + TIMEOUT
            models = inventory(call(self.connection, "tags", deadline))
            if not any(m["name"] == req["model"] and m["ready"] for m in models):
                raise Rejected("LOCAL_MODEL_MISSING", 502)
            return filtered(req, call(self.connection, self.path[1:], deadline, req))
        finally:
            self.server.slot.release()

    def do_GET(self):
        try:
            self.reply(200, self.dispatch())
        except Rejected as err:
            self.reply(err.status, {"code": err.code})
        except TimeoutError:
            self.reply(502, {"code": "LOCAL_TIMEOUT"})
        except (ValueError, RecursionError, OverflowError):
            self.reply(502, {"code": "LOCAL_INVALID_RESPONSE"})
        except (OSError, http.client.HTTPException):
            self.reply(502, {"code": "LOCAL_UNAVAILABLE"})

    do_POST = do_GET


class Bridge(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True

    def __init__(self, listener, key):
        if not re.fullmatch("[0-9a-fA-F]{64}", key):
            raise RuntimeError("Invalid private bridge configuration")
        socketserver.BaseServer.__init__(self, listener.getsockname(), Handler)
        self.socket = listener
        self.slot = threading.Lock()
        self.auth = b"Bearer " + key.encode()

    def handle_error(self, request, client_address):
        # Caller may disconnect while a response is in flight.
        pass


def main():
    if os.getenv("LISTEN_PID") != str(os.getpid()) or os.getenv("LISTEN_FDS") != "1":
        raise RuntimeError("Expected one socket passed by systemd")
    if os.getenv("HYBRID_AI_QWEN", QWEN) != QWEN or os.getenv("HYBRID_AI_ALLOW_CLOUD") != "false":
        raise RuntimeError("Only local Qwen3 0.6B is supported")
    listener = socket.socket(fileno=3)
    if (listener.family != socket.AF_UNIX or listener.type != socket.SOCK_STREAM or
            not listener.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN) or
            listener.getsockname() != SOCKET_PATH):
        raise RuntimeError("Unexpected inference socket")
    with Bridge(listener, os.environ.pop("HYBRID_AI_TOKEN", "")) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
