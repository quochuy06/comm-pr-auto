import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { BGE, BGE_DIGEST, QWEN } from "../src/services/localAI.js";
import { modelStatus, generateJSON, embedTexts } from "../src/services/hybridAI.js";
import { createBridge } from "../scripts/ai-bridge.mjs";

const answer = {
  requestId: "test-C01", task: "knowledge.answer", prompt: "Local-only text", mode: "AUTO",
  schema: { type: "object", properties: { reply: { type: "string" } }, required: ["reply"] },
  cloudInput: { safeToShare: true, risk: "LOW", sensitive: false, evidence: "SUFFICIENT",
    question: "Còn mở cửa?", excerpts: ["Mở đến 21h."], userId: "private" },
};

async function listen(t, server, socket) {
  if (socket) server.listen(socket);
  else server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  return server.address().port;
}

function configure(t, extra = {}) {
  const saved = process.env;
  process.env = { ...saved, HYBRID_AI_TOKEN: randomBytes(32).toString("hex"), HYBRID_AI_SOCKET: "",
    HYBRID_AI_PROVIDER: "ollama", HYBRID_AI_LOG: "false", HYBRID_AI_TIMEOUT_MS: "15000",
    HYBRID_AI_ALLOW_CLOUD: "false", GEMINI_API_KEY: "", GEMINI_MODEL: "gemini-test", ...extra };
  t.after(() => { process.env = saved; });
}

async function bridge(t) {
  configure(t);
  const state = { digest: BGE_DIGEST, calls: [], response: '{"reply":"21h"}', active: 0, max: 0 };
  const ollamaPort = await listen(t, createServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    if (req.url === "/api/tags")
      return res.end(JSON.stringify({ models: [{ name: QWEN }, { name: BGE + ":latest", digest: state.digest }] }));
    let input = "";
    for await (const chunk of req) input += chunk;
    state.calls.push(JSON.parse(input));
    state.max = Math.max(state.max, ++state.active);
    await new Promise(r => setTimeout(r, 20));
    state.active--;
    if (req.url === "/api/embed") return res.end(JSON.stringify({
      model: BGE, embeddings: [Array(state.dimensions ?? 1024).fill(0.1)],
    }));
    assert.equal(req.url, "/api/generate");
    res.end(JSON.stringify({ model: QWEN, done: true, done_reason: "stop", response: state.response }));
  }));
  const port = await listen(t, createBridge({ ollamaPort }));
  process.env.HYBRID_AI_PORT = String(port);
  return { state, port };
}

test("private bridge requires its own key, pins BGE weights and exposes no arbitrary upstream route", async t => {
  const { state, port } = await bridge(t);
  const status = await modelStatus();
  assert.equal(status.errorCode, null);
  assert.equal(status.allowCloud, false);
  assert.equal(status.timeoutMs, 15000);
  assert.deepEqual(status.models.map(m => m.ready), [true, true]);
  const rejected = await fetch("http://127.0.0.1:" + port + "/api/pull", {
    method: "POST", headers: { authorization: "Bearer " + process.env.HYBRID_AI_TOKEN },
  });
  assert.equal(rejected.status, 404);
  assert.equal((await embedTexts(["Cà phê".normalize("NFD")]))[0].length, 1024);
  assert.deepEqual(state.calls[0], { model: BGE, input: ["Cà phê"], truncate: false });
  state.dimensions = 2;
  await assert.rejects(embedTexts(["test"]), { code: "LOCAL_INVALID_RESPONSE" });
  state.digest = "changed";
  assert.equal((await modelStatus()).errorCode, "LOCAL_MODEL_MISSING");
  await assert.rejects(embedTexts(["test"]), { code: "LOCAL_MODEL_MISSING" });
  process.env.HYBRID_AI_TOKEN = "1".repeat(64);
  assert.equal((await modelStatus()).errorCode, "LOCAL_UNAUTHORIZED");
  delete process.env.HYBRID_AI_TOKEN;
  assert.equal((await modelStatus()).errorCode, "LOCAL_NOT_CONFIGURED");
});

test("serializes local work and stops on OFF, invalid JSON or review fields injected by the model", async t => {
  const { state } = await bridge(t);
  const [a,b] = await Promise.all([generateJSON(answer), generateJSON(answer)]);
  assert.equal(a.telemetry.model, QWEN);
  assert.equal(b.result.reply, "21h");
  assert.equal(state.max, 1);
  await assert.rejects(generateJSON({ ...answer, mode: "OFF" }), { code: "AI_POLICY_BLOCKED" });
  assert.equal(state.calls.length, 2);
  process.env.HYBRID_AI_ALLOW_CLOUD = "true";
  process.env.GEMINI_API_KEY = "test";
  for (const response of ["{", "[]", '{"reply":"21h","approved":true}']) {
    state.response = response;
    await assert.rejects(generateJSON(answer), { code: "LOCAL_INVALID_RESPONSE", needsHuman: true });
  }
});
