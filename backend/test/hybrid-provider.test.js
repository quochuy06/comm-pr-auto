import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const traces = [];
  const trace = { requestId: "qa-bge-1", onAttempt: a => traces.push(a) };
  await embedTexts(["Giờ mở cửa?"], trace);
  assert.equal(traces[0].requestId, trace.requestId);
  assert.equal(traces[0].model, BGE);
  assert.equal(traces[0].status, "SUCCEEDED");
  assert.equal(traces[0].fallbackReason, null);
  assert.ok(traces[0].latencyMs >= 0);
  state.dimensions = 2;
  await assert.rejects(embedTexts(["test"], trace), { code: "LOCAL_INVALID_RESPONSE" });
  assert.equal(traces[1].status, "FAILED");
  assert.equal(traces[1].requestId, trace.requestId);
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

function fakeCloud(t) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["x-goog-api-key"], "test");
    return Response.json({ modelVersion: "gemini-served", candidates: [{
      finishReason: "STOP", content: { parts: [{ text: '{"reply":"Mở tới 21h."}' }] },
    }] });
  });
  return calls;
}

test("cloud requires explicit policy, low risk and only projected evidence, never inbound labels", async t => {
  configure(t, { HYBRID_AI_PROVIDER: "gemini", GEMINI_API_KEY: "test" });
  const calls = fakeCloud(t);
  await assert.rejects(generateJSON(answer), { code: "AI_POLICY_BLOCKED" });
  process.env.HYBRID_AI_ALLOW_CLOUD = "true";
  for (const change of [{ evidence: "CONFLICT" }, { evidence: "INSUFFICIENT" }, { sensitive: true },
    { safeToShare: false }, { risk: "HIGH" }, { question: "user@example.org" }, { excerpts: ["090 123 4567"] }]) {
    await assert.rejects(generateJSON({ ...answer, cloudInput: { ...answer.cloudInput, ...change } }), { code: "AI_POLICY_BLOCKED" });
  }
  process.env.HYBRID_AI_SOCKET = join(tmpdir(), randomUUID());
  await assert.rejects(generateJSON({ ...answer, task: "community.classify" }), { code: "LOCAL_UNAVAILABLE" });
  assert.equal(calls.length, 0);
  const draft = await generateJSON(answer);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /private|Local-only|test-C01/);
  assert.equal(draft.telemetry.model, "gemini-served");
  assert.equal(draft.needsHuman, true);
});

test("a Unix socket timeout or disconnect allows just one opted-in fallback, preserving review and both attempts", async t => {
  configure(t, { HYBRID_AI_SOCKET: join(tmpdir(), randomUUID()), GEMINI_API_KEY: "test", HYBRID_AI_TIMEOUT_MS: "100" });
  const calls = fakeCloud(t);
  await assert.rejects(generateJSON(answer), { code: "LOCAL_UNAVAILABLE", needsHuman: true });
  process.env.HYBRID_AI_ALLOW_CLOUD = "true";
  const offline = await generateJSON(answer);
  assert.equal(offline.telemetry.fallbackReason, "LOCAL_UNAVAILABLE");
  await listen(t, createServer((req, res) => {
    if (req.url === "/status") res.end(JSON.stringify({ models: [QWEN, BGE].map(name => ({ name, ready: true })) }));
    else setTimeout(() => res.end("{}"), 150);
  }), process.env.HYBRID_AI_SOCKET);
  assert.equal((await modelStatus()).errorCode, null);
  const draft = await generateJSON(answer);
  assert.equal(calls.length, 2);
  assert.equal(draft.needsHuman, true);
  assert.equal(draft.attempts.length, 2);
  assert.equal(draft.telemetry.fallbackReason, "LOCAL_TIMEOUT");
  assert.equal(draft.attempts[0].model, null);
  assert.ok(draft.attempts.every(a => a.requestId === answer.requestId));
  assert.equal(draft.result.reply, "Mở tới 21h.");
});

test("no fallback on a rejected bridge key or untrusted model response", async t => {
  configure(t, { HYBRID_AI_ALLOW_CLOUD: "true", GEMINI_API_KEY: "test" });
  const calls = fakeCloud(t);
  const port = await listen(t, createServer((req, res) => {
    res.writeHead(401);
    res.end('{"code":"LOCAL_UNAUTHORIZED"}');
  }));
  process.env.HYBRID_AI_PORT = String(port);
  await assert.rejects(generateJSON(answer), { code: "LOCAL_UNAUTHORIZED", needsHuman: true });
  assert.equal(calls.length, 0);
});

test("status needs a session and internal classification honors server Page, channel and OFF",
  { skip: process.env.RUN_DB_TESTS !== "true" }, async t => {
    const { app } = await import("../src/app.js");
    const { default: db } = await import("../src/prisma.js");
    const { state } = await bridge(t);
    const pageId = "990" + Date.now();
    const key = randomUUID();
    Object.assign(process.env, {
      FACEBOOK_PAGE_ID: pageId, FACEBOOK_GRAPH_API_VERSION: "v26.0",
      FACEBOOK_PAGE_ACCESS_TOKEN: "test", N8N_CALLBACK_SECRET: key,
    });
    const port = await listen(t, createServer(app));
    const url = "http://127.0.0.1:" + port + "/api/";
    const classify = (fields, auth = key) => fetch(url + "workflow-internal/ai/classify", {
      method: "POST", headers: { "Content-Type": "application/json", "x-comm-token": auth },
      body: JSON.stringify({ pageId, requestId: "classify-C01", channel: "COMMENT", text: "Mở đến mấy giờ?", ...fields }),
    });
    assert.equal((await fetch(url + "ai/status")).status, 401);
    assert.equal((await classify({}, "wrong")).status, 401);
    assert.equal((await classify({ pageId: "other" })).status, 404);
    assert.equal((await classify({ requestId: null })).status, 400);
    assert.equal((await (await classify({ mode: "AUTO" })).json()).data.errorCode, "MODE_OFF");
    assert.equal(state.calls.length, 0);
    const channel = await db.automationChannel.create({ data: { pageId, channel: "COMMENT", mode: "SEMI_AUTO" } });
    t.after(async () => {
      await db.automationChannel.delete({ where: { id: channel.id } });
      await db.$disconnect();
    });
    state.response = JSON.stringify({ sentiment: "NEUTRAL", risk: "LOW", sensitive: false,
      intent: "INFORMATION", issueType: "INFORMATION" });
    const { data } = await (await classify({ provider: "gemini", allowCloud: true })).json();
    assert.equal(data.telemetry.requestId, "classify-C01");
    assert.equal(data.telemetry.model, QWEN);
    assert.equal(data.assessment.canLookup, true);
    const dangerous = await (await classify({ text: "Có người ngộ độc phải nhập viện" })).json();
    assert.equal(dangerous.data.needsHuman, true);
    assert.equal(dangerous.data.assessment.risk, "HIGH");
    assert.equal(dangerous.data.assessment.canLookup, false);
    assert.equal(state.calls.length, 2);
  });
