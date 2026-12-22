import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "../src/prisma.js";
import { QWEN } from "../src/services/localAI.js";
import { embedTexts, generateJSON } from "../src/services/hybridAI.js";
import { usageAction } from "../src/services/hybridUsage.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { runAnswerStep, waitingForAnswer } from "../src/services/answerWorkflow.js";
import { createContractJob, claimContractJob, finalizeContractJob } from "../src/services/workflowRuntime.js";
import { createFaq, transitionKnowledge } from "../src/services/knowledge.js";

const request = () => ({
  requestId: randomUUID(), task: "knowledge.answer", mode: "AUTO", prompt: "Local prompt only",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  cloudInput: { safeToShare: true, evidence: "SUFFICIENT", risk: "LOW", sensitive: false,
    question: "Giờ mở cửa?", excerpts: ["Mở cửa lúc 7h."] },
});

function offline(t) {
  const saved = process.env;
  process.env = { ...saved, HYBRID_AI_TOKEN: randomBytes(32).toString("hex"),
    HYBRID_AI_PROVIDER: "ollama", HYBRID_AI_SOCKET: join(tmpdir(), randomUUID()),
    HYBRID_AI_ALLOW_CLOUD: "true", HYBRID_AI_TIMEOUT_MS: "3000",
    GEMINI_MODEL: "gemini-test", GEMINI_API_KEY: "offline-test" };
  t.after(() => { process.env = saved; });
  // Refuse any unplanned egress, even if a developer has real keys set.
  return t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
}

async function listen(t, handle) {
  const server = createServer((req, res) => {
    req.resume();
    handle(res);
  });
  server.listen(process.env.HYBRID_AI_SOCKET);
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
}

function respond(res, data = { reply: "Mở cửa lúc 7h." }) {
  res.end(JSON.stringify({ model: QWEN, response: JSON.stringify(data) }));
}

test("HUY-AI05 disconnected laptop and failed Gemini yield two failed attempts and a human handoff", async t => {
  const cloud = offline(t);
  const input = request();
  await assert.rejects(generateJSON(input), error => {
    assert.equal(error.code, "CLOUD_UNAVAILABLE");
    assert.equal(error.needsHuman, true);
    assert.deepEqual(error.attempts.map(x => x.errorCode), ["LOCAL_UNAVAILABLE", "CLOUD_UNAVAILABLE"]);
    assert.ok(error.attempts.every(x => x.requestId === input.requestId && x.status === "FAILED" && !x.model));
    assert.equal(error.telemetry.fallbackReason, "LOCAL_UNAVAILABLE");
    assert.equal(error.result, undefined);
    return true;
  });
  assert.equal(cloud.mock.callCount(), 1);
  const payload = cloud.mock.calls[0].arguments[1].body;
  assert.ok(!payload.includes(input.prompt) && !payload.includes(input.requestId));
  await assert.rejects(embedTexts(["Không chia sẻ"]), { code: "LOCAL_UNAVAILABLE", needsHuman: true });
  await assert.rejects(generateJSON({ ...request(), cloudInput: undefined }), { code: "LOCAL_UNAVAILABLE" });
  const blocked = request();
  blocked.cloudInput.risk = "HIGH";
  await assert.rejects(generateJSON(blocked), { code: "AI_POLICY_BLOCKED", needsHuman: true });
  const localOnly = await classifyInbound({ channel: "COMMENT", text: "Mở cửa lúc mấy giờ?", mode: "AUTO" });
  assert.equal(localOnly.errorCode, "LOCAL_UNAVAILABLE");
  assert.equal(localOnly.assessment.canLookup, false);
  assert.equal(cloud.mock.callCount(), 1);
});

test("HUY-AI05 queue rejects overload, expires waiting work on time, recovers without sending stale prompts", async t => {
  const cloud = offline(t);
  let count = 0, release;
  const started = new Promise(resolve => { release = resolve; });
  await listen(t, res => {
    if (++count === 1) release(res);
    else respond(res);
  });
  const active = generateJSON(request());
  const held = await started;
  process.env.HYBRID_AI_TIMEOUT_MS = "80";
  const queued = Array.from({ length: 7 }, () =>
    assert.rejects(generateJSON({ ...request(), cloudInput: undefined }), { code: "LOCAL_TIMEOUT", needsHuman: true }));
  // Observe the ninth rejection before awaiting the shorter queued deadlines.
  const busy = assert.rejects(generateJSON(request()), { code: "LOCAL_BUSY", needsHuman: true });
  try {
    await Promise.all([busy, ...queued]);
    assert.equal(count, 1);
    assert.equal(held.writableEnded, false);
  } finally {
    respond(held);
  }
  assert.equal((await active).telemetry.status, "SUCCEEDED");
  process.env.HYBRID_AI_TIMEOUT_MS = "3000";
  assert.equal((await generateJSON(request())).telemetry.model, QWEN);
  assert.equal(count, 2);
  assert.equal(cloud.mock.callCount(), 0);
});

test("HUY-AI05 a busy bridge and invalid classification labels are failed attempts, never cloud retries", async t => {
  const cloud = offline(t);
  let body;
  await listen(t, res => {
    if (body) return respond(res, body);
    res.writeHead(429);
    res.end('{"code":"LOCAL_BUSY"}');
  });
  await assert.rejects(generateJSON(request()), { code: "LOCAL_BUSY", needsHuman: true });
  const labels = { sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false };
  for (const [data, expected] of [[{ ...labels, send: true }, "INVALID_STRUCTURE"],
    [{ ...labels, risk: "UNKNOWN" }, "INVALID_LABEL"], [{ ...labels, sensitive: "false" }, "INVALID_LABEL"]]) {
    body = data;
    const call = await classifyInbound({ channel: "MESSENGER", text: "Xin chào", mode: "AUTO" });
    assert.equal(call.errorCode, expected);
    assert.equal(call.needsHuman, true);
    assert.equal(call.telemetry.status, "FAILED");
    assert.equal(call.telemetry.errorCode, "LOCAL_INVALID_RESPONSE");
    assert.equal(call.assessment.canLookup, false);
  }
  assert.equal(cloud.mock.callCount(), 0);
});

test("HUY-AI05 replaying a failed answer step or callback cannot generate a second charge or reply",
  { skip: process.env.RUN_DB_TESTS !== "true" }, async t => {
    const cloud = offline(t);
    const pageId = randomUUID(), requestId = randomUUID();
    const question = "Giờ mở cửa của Hiên vào thứ Bảy?";
    const doc = await createFaq(db, pageId, { title: "Giờ mở cửa", question, answer: "Hiên mở cửa từ 7h đến 21h mỗi ngày." }, "editor");
    t.after(async () => {
      await db.workflowJob.deleteMany({ where: { entityId: requestId } });
      await db.auditLog.deleteMany({ where: { entityId: { in: [requestId, doc.id] } } });
      await db.knowledgeDocument.delete({ where: { id: doc.id } });
    });
    await transitionKnowledge(db, pageId, doc.id, "submit", { expectedVersion: 1 }, "editor");
    await transitionKnowledge(db, pageId, doc.id, "review", { expectedVersion: 1, decision: "APPROVE" }, "reviewer");
    const job = await createContractJob(db, {
      contractVersion: 1, kind: "knowledge.answer", pageId, entityId: requestId, correlationId: requestId,
      versions: { input: 1, config: 1, content: 1 }, context: { requestId, question, channel: "INTERNAL" },
    });
    const { envelope, attempt } = await claimContractJob(db, job.id, "outage");
    await db.workflowAttempt.update({ where: { id: attempt.id }, data: { providerJobId: waitingForAnswer } });
    const step = { pageId, requestId, attemptId: attempt.id, jobId: job.id };
    const failure = await runAnswerStep(db, step);
    assert.equal(failure.errorCode, "LOCAL_UNAVAILABLE");
    assert.equal(failure.needsHuman, true);
    assert.equal(failure.reply, null);
    assert.deepEqual(await runAnswerStep(db, step), failure);
    const callback = { ...envelope, status: "FAILED", sources: [],
      error: { code: failure.errorCode, message: failure.reason } };
    const [first, replay] = await Promise.all([finalizeContractJob(db, callback), finalizeContractJob(db, callback)]);
    assert.deepEqual(replay, first);
    assert.equal(first.status, "FAILED");
    assert.equal(first.answer.reply, null);
    assert.equal(first.answer.needsHuman, true);
    assert.deepEqual(await runAnswerStep(db, step), { requestId, duplicate: true });
    assert.equal(await db.auditLog.count({ where: { entityId: requestId, action: usageAction } }), 1);
    assert.equal(await db.replyDecision.count({ where: { pageId } }), 0);
    assert.equal(cloud.mock.callCount(), 0);
  });

test("HUY-AI05 both endpoints time out, one fallback only and no automatic send", async t => {
  const cloud = offline(t);
  cloud.mock.mockImplementation(async (_, { signal }) => {
    await once(signal, "abort");
    throw signal.reason;
  });
  process.env.HYBRID_AI_TIMEOUT_MS = "100";
  await listen(t, () => { /* Keep the request unanswered until the backend aborts. */ });
  await assert.rejects(generateJSON(request()), error => {
    assert.deepEqual(error.attempts.map(a => a.errorCode), ["LOCAL_TIMEOUT", "CLOUD_TIMEOUT"]);
    assert.equal(error.telemetry.fallbackReason, "LOCAL_TIMEOUT");
    assert.equal(error.needsHuman, true);
    assert.equal(error.result, undefined);
    return true;
  });
  assert.equal(cloud.mock.callCount(), 1);
});
