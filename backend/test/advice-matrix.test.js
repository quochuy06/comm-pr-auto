import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "../src/prisma.js";
import { startAdviceWorker } from "../src/services/adviceWorker.js";
import { classifyAdvice } from "../src/services/adviceClassification.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { runAnswerStep } from "../src/services/answerWorkflow.js";
import { draftKnowledgeAnswer } from "../src/services/knowledgeAnswer.js";
import { gateAdvice, queueAdviceInbound, routeAdvice, sendAdvice } from "../src/services/replyAdvice.js";
import { reviewReplyDecision } from "../src/services/replyDecisions.js";
import { finalizeContractJob } from "../src/services/workflowRuntime.js";

const question = "Quán mở cửa từ mấy giờ?";
const answer = "Quán mở cửa từ 7h đến 21h.";
const skip = process.env.RUN_DB_TESTS !== "true";
const blocked = {
  crisis: "RISK_REQUIRES_REVIEW",
  superseded: "SOURCE_CHANGED",
  disconnected: "AI_NOT_PASSED",
  missing: "MISSING_APPROVED_SOURCES",
  conflict: "KNOWLEDGE_CONFLICT",
};
const scenarios = ["valid", ...Object.keys(blocked), "revoked-before-send", "disabled-before-send"];
const inference = (requestId, task, result) => ({
  result, needsHuman: false,
  telemetry: { requestId, task, provider: "ollama", model: "qwen3:4b-instruct",
    status: "SUCCEEDED", latencyMs: 20, errorCode: null },
});

async function fixture(t, channel, mode, scenario) {
  const pageId = randomUUID(), remoteId = randomUUID(), senderId = randomUUID();
  const incomingAt = new Date(), externalPostId = randomUUID(), postId = randomUUID();
  const text = scenario === "crisis" ? "Khách bị ngộ độc phải nhập viện." : question;
  const original = process.env;
  process.env = { ...original, REPLY_ADVICE_ENABLED: "true", N8N_BASE_URL: "http://127.0.0.1:9",
    N8N_CALLBACK_SECRET: randomUUID(), HYBRID_AI_PROVIDER: "ollama", HYBRID_AI_ALLOW_CLOUD: "false",
    HYBRID_AI_TOKEN: randomBytes(32).toString("hex"), HYBRID_AI_SOCKET: join(tmpdir(), randomUUID()) };
  t.after(async () => {
    process.env = original;
    const requests = await db.adviceInbound.findMany({ where: { pageId }, select: { id: true } });
    const decisions = await db.replyDecision.findMany({ where: { pageId }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: [...requests, ...decisions].map(r => r.id) } } });
    await db.replyDecision.deleteMany({ where: { pageId } });
    await db.adviceInbound.deleteMany({ where: { pageId } });
    await db.workflowJob.deleteMany({ where: { kind: "knowledge.answer", entityId: { in: requests.map(r => r.id) } } });
    await db.automationChannel.deleteMany({ where: { pageId } });
    await db.knowledgeDocument.deleteMany({ where: { pageId } });
    await db.post.deleteMany({ where: { id: postId } });
  });
  // Only the HTTP transport to n8n is stubbed. The real dispatcher must
  // claim a lease, stage an answer and validate the returned contract.
  const webhook = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const config = await db.automationChannel.create({ data: { pageId, channel, mode,
    updatedAt: new Date(+incomingAt - 1000) } });
  const commentId = channel === "COMMENT" ? randomUUID() : null;
  if (commentId) {
    await db.post.create({ data: { id: postId, topic: "QA", status: "PUBLISHED", publishedAt: incomingAt,
      schedule: { create: { pageId, scheduledAt: incomingAt, status: "PUBLISHED", target: "FACEBOOK",
        contentHash: "qa", externalPostId } } } });
    await db.comment.create({ data: { postId, pageId, id: commentId, author: "QA", text,
      source: "FACEBOOK", externalId: remoteId, sourceHash: createHash("sha256").update(text).digest("hex"),
      analysisStatus: "DONE", risk: "LOW", autoReplyEligible: true } });
  }
  const msg = { pageId, channel, remoteId, text, incomingAt,
    ...(commentId ? { commentId, stage: "COMMENT_TRIAGE" } : { senderId, stage: "CLASSIFY" }) };
  await queueAdviceInbound(db, msg);
  await queueAdviceInbound(db, msg);
  const rows = await db.adviceInbound.findMany({ where: { pageId } });
  const sends = [];
  const remote = { id: remoteId, from: { id: senderId }, message: text };
  const clientFactory = t.mock.fn(() => ({
    pageId, identity: async () => {},
    comments: async () => ({ comments: [{ ...remote, parent: { id: externalPostId } }] }),
    incomingMessage: async () => ({ ...remote, created_time: incomingAt.toISOString(), to: { data: [{ id: pageId }] } }),
    reply: async (to, body) => { sends.push(["COMMENT", to, body]); return randomUUID(); },
    sendMessage: async (to, body) => { sends.push(["MESSENGER", to, body]); return randomUUID(); },
  }));
  return { pageId, config, rows, webhook, clientFactory, sends, to: commentId ? remoteId : senderId };
}

async function answerAndReplay(env, scenario) {
  const { jobId, attemptId, pageId, context: { requestId } } = env;
  const doc = await db.knowledgeDocument.create({ data: { pageId, title: "Giờ mở cửa" } });
  const version = await db.knowledgeVersion.create({ data: {
    documentId: doc.id, version: 1, status: "APPROVED", createdBy: "qa", body: { question, answer },
    chunks: { create: { text: answer, ordinal: 0, locator: "FAQ" } },
  }, include: { chunks: true } });
  const activate = activeVersionId => db.knowledgeDocument.update({ where: { id: doc.id }, data: { activeVersionId } });
  await activate(version.id);
  const source = { id: version.id, version: 1, documentId: doc.id, chunkId: version.chunks[0].id,
    pageId, excerpt: answer, title: doc.title, locator: "FAQ" };
  const retrieve = async () => ({
    status: scenario === "missing" ? "INSUFFICIENT" : scenario === "conflict" ? "CONFLICT" : "SUFFICIENT",
    sources: [source], retrieval: { mode: "HYBRID" },
  });
  // In the disconnected case the actual AI client reaches an absent local
  // Unix socket. All other successful model outputs are deterministic.
  const generate = scenario === "disconnected" ? undefined :
    async () => inference(requestId, "knowledge.answer", { reply: "A1" });
  const step = { jobId, attemptId, requestId, pageId };
  const result = await runAnswerStep(db, step, (client, input) =>
    draftKnowledgeAnswer(client, input, { retrieve, generate }));
  if (scenario === "disconnected") assert.equal(result.errorCode, "LOCAL_UNAVAILABLE");
  else assert.equal(result.errorCode, null);
  if (scenario === "superseded") {
    const newer = await db.knowledgeVersion.create({ data: {
      documentId: doc.id, version: 2, status: "APPROVED", createdBy: "qa", body: { question, answer: "Mở cửa lúc 9h." },
    } });
    await activate(newer.id);
  }
  const callback = result.errorCode
    ? { ...env, status: "FAILED", sources: [], error: { code: result.errorCode, message: result.reason } }
    : { ...env, status: "SUCCEEDED", result,
      sources: result.sources.map(({ id, version, pageId }) => ({ id, version, pageId })) };
  const [receipt, replay] = await Promise.all([finalizeContractJob(db, callback), finalizeContractJob(db, callback)]);
  assert.deepEqual(replay, receipt);
  assert.equal(receipt.status, ["superseded", "disconnected"].includes(scenario) ? "FAILED" : "SUCCEEDED");
  if (scenario === "superseded") assert.equal(receipt.answer.errorCode, "SOURCE_CHANGED");
  assert.deepEqual(await runAnswerStep(db, step, assert.fail), { requestId, duplicate: true });
  assert.equal(await db.workflowAttempt.count({ where: { jobId } }), 1);
  return doc.id;
}

async function check(t, channel, mode, scenario) {
  const { pageId, config, rows, webhook, clientFactory, sends, to } = await fixture(t, channel, mode, scenario);
  if (mode === "OFF") {
    assert.equal(rows.length, 0);
    assert.equal(await db.replyDecision.count({ where: { pageId } }), 0);
    assert.equal(await db.facebookReply.count({ where: { pageId } }), 0);
    assert.equal(await db.workflowJob.count({ where: {
      kind: "knowledge.answer", contractSnapshot: { path: ["pageId"], equals: pageId },
    } }), 0);
    assert.equal(webhook.mock.callCount(), 0);
    t.diagnostic("No inbound, answer job or decision / mock sends=0");
    return;
  }
  assert.equal(rows.length, 1);
  const { id } = rows[0];
  // Even a falsely benign model assessment must not authorize a crisis reply.
  const compact = channel === "MESSENGER" && mode === "AUTO" && scenario !== "crisis";
  const classify = input => classifyInbound(input, async () => inference(id, "community.classify", compact ? { label: "FAQ" } : {
    sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false,
    ...(channel === "COMMENT" ? { issueType: "INFORMATION" } : {}),
  }));
  const classified = await classifyAdvice(db, id, channel, { classify });
  assert.equal(classified.assessment.canLookup, scenario !== "crisis");
  const { jobId } = await routeAdvice(db, id);
  const dispatched = scenario !== "crisis";
  assert.equal(webhook.mock.callCount(), Number(dispatched));
  let docId;
  if (dispatched) {
    const [url, options] = webhook.mock.calls[0].arguments;
    assert.equal(url, "http://127.0.0.1:9/webhook/draft-answer");
    const env = JSON.parse(options.body);
    assert.equal(env.jobId, jobId);
    assert.equal(env.context.requestId, id);
    assert.equal(env.context.channel, channel);
    docId = await answerAndReplay(env, scenario);
  } else assert.equal(jobId, null);

  const decision = await gateAdvice(db, id);
  assert.equal(await gateAdvice(db, id), null);
  assert.equal(await db.replyDecision.count({ where: { pageId } }), 1);
  const auto = mode === "AUTO";
  if (blocked[scenario]) {
    assert.equal(decision.decision, "NEEDS_HUMAN");
    assert.equal(decision.reason, blocked[scenario]);
    assert.equal(decision.replyText, null);
    assert.equal(decision.status, "PENDING");
    assert.equal(decision.sendStatus, null);
  } else {
    assert.equal(decision.decision, auto ? "READY_TO_SEND" : "PENDING_APPROVAL");
    assert.equal(decision.reason, auto ? "SOURCE_AND_REVIEW_PASSED" : "MODE_REQUIRES_REVIEW");
    assert.equal(decision.status, auto ? "APPROVED" : "PENDING");
    assert.equal(decision.sendStatus, auto ? "PENDING" : null);
    assert.equal(decision.replyText, answer);
    assert.equal(decision.sourceSnapshot.sources[0].documentId, docId);
  }
  if (scenario === "revoked-before-send")
    await db.knowledgeDocument.update({ where: { id: docId }, data: { archivedAt: new Date() } });
  if (scenario === "disabled-before-send")
    await db.automationChannel.update({ where: { id: config.id }, data: { mode: "OFF", version: { increment: 1 } } });
  if (scenario !== "valid" && decision.status === "PENDING") {
    await assert.rejects(reviewReplyDecision(db, decision.id, { approve: true, confirmSend: true,
      reviewer: "qa", expectedUpdatedAt: decision.updatedAt.toISOString() }), { status: 409 });
  }
  const send = () => sendAdvice(db, decision.id, { clientFactory });
  const results = await Promise.all([send(), send()]);
  const allowed = auto && scenario === "valid";
  assert.deepEqual(results.map(r => r.status).sort(), allowed ? ["IGNORED", "SENT"] : ["IGNORED", "IGNORED"]);
  assert.equal(clientFactory.mock.callCount(), Number(allowed));
  assert.deepEqual(sends, allowed ? [[channel, to, answer]] : []);
  const row = await db.replyDecision.findUniqueOrThrow({ where: { id: decision.id } });
  const revoked = ["revoked-before-send", "disabled-before-send"].includes(scenario);
  const expected = allowed ? "SENT" : auto && revoked ? "SKIPPED" : null;
  assert.equal(row.sendStatus, expected);
  assert.equal(Boolean(row.externalReplyId), allowed);
  assert.equal(await db.facebookReply.count({ where: { pageId } }), Number(allowed && channel === "COMMENT"));
  assert.equal(await db.auditLog.count({ where: { action: "REPLY_ADVICE_DELIVERY", entityId: row.id } }), Number(allowed));
  t.diagnostic([row.decision, row.reason, row.sendStatus ?? "no queue", "mock sends=" + sends.length].join(" / "));
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  for (const mode of ["OFF", "SEMI_AUTO", "AUTO"]) {
    for (const scenario of mode === "OFF" ? ["valid"] : scenarios) {
      test(`PHUC-AI07 ${channel} / ${mode} / ${scenario}`, { skip }, t => check(t, channel, mode, scenario));
    }
  }
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  test(`Fast AUTO worker / ${channel} / one delivery despite competing polls`, { skip }, async t => {
    const { pageId, rows, webhook, clientFactory, sends, to } = await fixture(t, channel, "AUTO", "valid");
    const id = rows[0].id;
    const classify = input => classifyInbound(input, async () => inference(id, "community.classify", channel === "MESSENGER" ? { label: "FAQ" } : {
      sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false,
      ...(channel === "COMMENT" ? { issueType: "INFORMATION" } : {}),
    }));
    let tick;
    const stop = startAdviceWorker(db, {
      resolvePage: () => pageId,
      schedule: run => { tick = run; return { unref() {} }; },
      handlers: {
        classifyAdvice: (client, key, ch) => classifyAdvice(client, key, ch, { classify }),
        routeAdvice, gateAdvice,
        sendAdvice: (client, key) => sendAdvice(client, key, { clientFactory }),
      },
    });
    t.after(stop);
    await tick();
    await Promise.all([tick(), routeAdvice(db, id)]);
    assert.equal(webhook.mock.callCount(), 1);
    const env = JSON.parse(webhook.mock.calls[0].arguments[1].body);
    await tick();
    assert.equal(sends.length, 0);
    await answerAndReplay(env, "valid");
    await tick();
    const decision = await db.replyDecision.findUniqueOrThrow({ where: { adviceKey: id } });
    await Promise.all([tick(), sendAdvice(db, decision.id, { clientFactory })]);
    await tick();
    assert.deepEqual(sends, [[channel, to, answer]]);
    assert.equal(clientFactory.mock.callCount(), 1);
  });
}
