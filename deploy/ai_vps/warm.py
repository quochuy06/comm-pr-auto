"""Preload both on boot using the same bounded CPU options as the bridge."""
import http.client
import json
import runpy
import time

bridge = runpy.run_path("/opt/comm-pr-auto/hybrid-ai/ops/bridge.py")
payload = bridge["payload"]


def call(path, body=None):
    con = http.client.HTTPConnection("127.0.0.1", bridge["PORT"], timeout=35)
    try:
        con.request("POST" if body else "GET", "/api/" + path, json.dumps(body) if body else None,
                    {"Content-Type": "application/json"})
        with con.getresponse() as response:
            if response.status != 200:
                raise RuntimeError("Ollama not ready")
            return json.loads(response.read(1_000_000))
    finally:
        con.close()


for attempt in range(15):
    try:
        models = bridge["inventory"](call("tags"))
        break
    except OSError:
        if attempt == 14:
            raise
        time.sleep(0.5)
if not all(m["ready"] for m in models):
    raise RuntimeError("Missing model or unexpected BGE-M3 revision")
for req in (payload("/generate", {"prompt": "Respond with a JSON object containing the label REVIEW.", "schema": {
        "type": "object", "properties": {"label": {"type": "string", "enum": ["REVIEW"]}},
        "required": ["label"], "additionalProperties": False}}),
        payload("/embed", {"texts": ["Hiên Cà Phê"]})):
    data = call("embed" if "input" in req else "generate", req)
    bridge["filtered"](req, data)
    print("Ready", req["model"], "prompt tokens", data.get("prompt_eval_count"))
