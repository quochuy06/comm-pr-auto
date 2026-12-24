"""Only generated fake credentials and in-process, local mock endpoints."""
import http.client
import http.server
import json
import os
import secrets
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch
if __package__:
    from . import bridge
else:
    import bridge

GOOD = {"prompt": "Hiên mở cửa mấy giờ?", "schema": {
    "type": "object", "properties": {"reply": {"type": "string", "enum": ["A1", "INSUFFICIENT"]}},
    "required": ["reply"], "additionalProperties": False,
}}


class Fake(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        assert self.path == "/api/tags"
        self.emit(dict(models=[{"name": bridge.QWEN}, {"name": bridge.BGE + ":latest", "digest": self.server.digest}]))

    def emit(self, body):
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        try:
            self.wfile.write(raw)
        except OSError:
            pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(req)
        if self.path == "/api/embed":
            self.emit(dict(model=bridge.BGE, embeddings=[[0.5] * 1024 for _ in req["input"]]))
        else:
            assert self.path == "/api/generate"
            self.server.started.set()
            self.server.allow.wait(2)
            self.emit(dict(model=bridge.QWEN, done=True, done_reason=self.server.reason,
                           prompt_eval_count=self.server.tokens, response=self.server.response))


def background(server):
    t = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
    t.start()
    return t


class TestBridge(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=".")
        self.addCleanup(tmp.cleanup)
        self.sock = os.path.join(tmp.name, "mock.sock")
        self.key = secrets.token_hex(32)
        self.peer = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        self.peer.digest = bridge.BGE_DIGEST
        self.peer.reason = "stop"
        self.peer.tokens = 113
        self.peer.response = '{"reply":"A1"}'
        self.peer.requests = []
        self.peer.started = threading.Event()
        self.peer.allow = threading.Event()
        self.peer.allow.set()
        change = patch.object(bridge, "PORT", self.peer.server_port)
        change.start()
        self.addCleanup(change.stop)
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.bind(self.sock)
        s.listen()
        self.gateway = bridge.Bridge(s, self.key)
        for srv in (self.peer, self.gateway):
            t = background(srv)
            self.addCleanup(srv.server_close)
            self.addCleanup(t.join, 2)
            self.addCleanup(srv.shutdown)
        self.addCleanup(self.peer.allow.set)

    def send(self, path="/status", body=None, key=None, headers=None):
        con = http.client.HTTPConnection("localhost", timeout=3)
        con.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        con.sock.settimeout(4)
        con.sock.connect(self.sock)
        try:
            con.request("GET" if body is None else "POST", path,
                        None if body is None else json.dumps(body).encode(),
                        {"Authorization": "Bearer " + (self.key if key is None else key), **(headers or {})})
            res = con.getresponse()
            return res.status, json.loads(res.read())
        finally:
            con.close()

    def test_auth_and_routes(self):
        self.assertEqual(self.send(key="wrong"), (401, {"code": "LOCAL_UNAUTHORIZED"}))
        self.assertEqual(self.send("/api/tags")[0], 404)
        self.assertEqual(self.send("/generate")[0], 404)
        self.assertEqual(self.send("/status", {})[0], 404)
        self.assertEqual(self.send("/embed", {"texts": ["a"] * 9})[0], 400)
        self.assertEqual(self.send("/embed", {"texts": ["a" * 12001]})[0], 400)
        self.assertEqual(self.send("/generate", {}, headers={"Content-Length": "400001"})[0], 413)
        self.assertEqual(self.send("/generate", {**GOOD, "model": "wrong"})[0], 400)
        self.assertEqual(self.send("/generate", {**GOOD, "schema": {"type": "object"}})[0], 400)
        self.assertFalse(self.peer.requests)

    def test_real_protocol(self):
        self.assertTrue(all(m["ready"] for m in self.send()[1]["models"]))
        status, data = self.send("/generate", GOOD)
        self.assertEqual((status, data), (200, {"model": bridge.QWEN, "response": '{"reply":"A1"}'}))
        q = self.peer.requests[0]
        self.assertEqual(q["prompt"], GOOD["prompt"])
        self.assertEqual(q["format"], GOOD["schema"])
        self.assertEqual(q["options"], dict(temperature=0, num_ctx=1536, num_predict=90, num_thread=2, num_batch=64, use_mmap=True))
        self.assertFalse(q["think"] or q["stream"] or q["truncate"] or q["shift"])
        status, data = self.send("/embed", {"texts": ["a", "b"]})
        self.assertEqual((status, data["model"], len(data["embeddings"])), (200, bridge.BGE, 2))
        self.assertFalse(self.peer.requests[1]["truncate"])
        self.assertEqual(self.peer.requests[1]["options"], dict(num_ctx=1024, num_thread=2, num_batch=512, use_mmap=True))

    def test_context_limit(self):
        self.assertEqual(self.send("/generate", {**GOOD, "prompt": "x"*5001})[0], 400)
        self.assertFalse(self.peer.requests)
        for n in (None, 0, 1446, 1536):
            self.peer.tokens = n
            self.assertEqual(self.send("/generate", GOOD), (502, {"code": "LOCAL_INVALID_RESPONSE"}))

    def test_wrong_digest(self):
        self.peer.digest = "other"
        self.assertFalse(self.send()[1]["models"][1]["ready"])
        self.assertEqual(self.send("/embed", {"texts": ["abc"]}), (502, {"code": "LOCAL_MODEL_MISSING"}))
        self.assertFalse(self.peer.requests)

    def test_busy(self):
        self.peer.allow.clear()
        results = []
        t = threading.Thread(target=lambda: results.append(self.send("/generate", GOOD)))
        t.start()
        self.assertTrue(self.peer.started.wait(1))
        self.assertEqual(self.send("/generate", GOOD), (429, {"code": "LOCAL_BUSY"}))
        self.assertEqual(self.send()[0], 200)
        self.peer.allow.set()
        t.join(2)
        self.assertEqual(results[0][0], 200)

    def test_fail_closed(self):
        self.peer.reason = "length"
        self.assertEqual(self.send("/generate", GOOD), (502, {"code": "LOCAL_INVALID_RESPONSE"}))
        self.peer.reason = "stop"
        for malformed in ("invalid", '{"reply":"A9"}', '{"reply":"A1","extra":1}'):
            self.peer.response = malformed
            self.assertEqual(self.send("/generate", GOOD), (502, {"code": "LOCAL_INVALID_RESPONSE"}))

    def test_timeout(self):
        self.peer.allow.clear()
        with patch.object(bridge, "TIMEOUT", 0.2):
            self.assertEqual(self.send("/generate", GOOD), (502, {"code": "LOCAL_TIMEOUT"}))


if __name__ == "__main__":
    unittest.main()
