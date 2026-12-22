import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";

async function run(t, ready, cloud = false) {
  const token = randomBytes(32).toString("hex");
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization === "Bearer " + token]);
    res.end(JSON.stringify({ models: [{ name: "bge-m3", ready }, { name: "qwen3:4b-instruct", ready: true }] }));
  });
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const child = spawn(process.execPath, ["scripts/check-hybrid-runtime.mjs"], {
    cwd: new URL("../", import.meta.url),
    env: { DEMO_OFFLINE: "true", HYBRID_AI_TOKEN: token, HYBRID_AI_PORT: String(server.address().port),
      HYBRID_AI_ALLOW_CLOUD: String(cloud), GEMINI_API_KEY: "dummy" },
  });
  let out = "", err = "";
  child.stdout.on("data", chunk => out += chunk);
  child.stderr.on("data", chunk => err += chunk);
  const [code] = await once(child, "close");
  assert.equal(err, "");
  assert.ok(!out.includes(token));
  assert.deepEqual(calls, Array(ready && !cloud ? 2 : 1).fill(["GET", "/status", true]));
  return { code, rows: out.trim().split("\n").map(line => JSON.parse(line)) };
}

test("runtime check uses only status and recovers after the isolated socket failure", async t => {
  const { code, rows } = await run(t, true);
  assert.equal(code, 0);
  assert.deepEqual(rows.map(r => r.stage), ["initial", "isolated-offline", "restored"]);
  assert.deepEqual(rows.map(r => r.errorCode ?? null), [null, "LOCAL_UNAVAILABLE", null]);
});
test("runtime check rejects unavailable models and enabled cloud fallback", async t => {
  assert.equal((await run(t, false)).code, 1);
  assert.equal((await run(t, true, true)).code, 1);
});
