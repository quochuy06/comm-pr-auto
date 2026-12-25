import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "../src/prisma.js";
import { startAdviceWorker } from "../src/services/adviceWorker.js";
import { classifyAdvice } from "../src/services/adviceClassification.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { QWEN } from "../src/services/localAI.js";
import { runAnswerStep } from "../src/services/answerWorkflow.js";
import { draftKnowledgeAnswer } from "../src/services/knowledgeAnswer.js";
import { gateAdvice, queueAdviceInbound, routeAdvice, sendAdvice } from "../src/services/replyAdvice.js";
import { editReplyDecision, reviewAndSendReply, reviewReplyDecision, suggestReplyDecision } from "../src/services/replyDecisions.js";
import { finalizeContractJob } from "../src/services/workflowRuntime.js";

const hours = { question: "Quán mở cửa từ mấy giờ?", answer: "Quán mở cửa từ 7h đến 21h." };
const budgetQuestion = "Với giá tiền 50000vnđ thì tôi có thể mua những đồ uống nào";
const drinks = [["Cà phê sữa đá", "29.000đ"], ["Trà đào cam sả", "40.000đ"], ["Matcha latte", "45.000đ"]];
const imageUrl = "https://top2lowcode.io.vn/media/hien-menu-cc3c827dc8.png";
const menu = {
  question: "Cho mình xin menu, thực đơn, bảng giá đồ uống với? Menu quán?",
  answer: "Dạ, anh/chị xem đủ 30 món nước và 10 món bánh của Hiên ở đây nhé. Giá trên menu là giá cuối cùng của từng món ạ. " + imageUrl,
};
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
  telemetry: { requestId, task, provider: "ollama", model: QWEN,
    status: "SUCCEEDED", latencyMs: 20, errorCode: null },
});

// Exercise the short and full classifier response schemas.
const classify = input => classifyInbound(input, async ({ schema }) =>
  inference(input.requestId, "community.classify", schema.properties.label ? { label: "FAQ" } : {
    sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false,
    ...(input.channel === "COMMENT" ? { issueType: "INFORMATION" } : {}),
  }));

async function fixture(t, channel, mode, scenario) {
  const pageId = randomUUID(), remoteId = randomUUID(), senderId = randomUUID();
  const incomingAt = new Date(), externalPostId = randomUUID(), postId = randomUUID();
  const text = scenario === "crisis" ? "Khách bị ngộ độc phải nhập viện." :
    scenario === "menu" ? "Cho mình xin menu" : scenario === "budget" ? budgetQuestion : hours.question;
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
  const budget = scenario === "budget";
  const { question, answer } = scenario === "menu" ? menu : hours;
  const excerpt = scenario === "menu" ? question + "\n" + answer : answer;
  const doc = await db.knowledgeDocument.create({ data: { pageId,
    ...(budget ? { kind: "UPLOAD", title: "Giá đồ uống" } : { title: scenario === "menu" ? "Thực đơn" : "Giờ mở cửa" }),
  } });
  const chunks = budget ? drinks.map(([name, price], ordinal) => ({
    ordinal, locator: "Giá " + ordinal,
    text: name + " bao nhiêu tiền?\nDạ, " + name + " giá " + price + " một ly ạ.",
  })) : [{ text: excerpt, ordinal: 0, locator: "FAQ" }];
  const version = await db.knowledgeVersion.create({ data: {
    documentId: doc.id, version: 1, status: "APPROVED", createdBy: "qa",
    body: budget ? { text: chunks.map(c => c.text).join("\n\n") } : { question, answer },
    chunks: { create: chunks },
  }, include: { chunks: true } });
  const activate = activeVersionId => db.knowledgeDocument.update({ where: { id: doc.id }, data: { activeVersionId } });
  await activate(version.id);
  const source = { id: version.id, version: 1, documentId: doc.id, chunkId: version.chunks[0].id,
    pageId, excerpt, title: doc.title, locator: "FAQ" };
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
    draftKnowledgeAnswer(client, input, { retrieve: budget ? assert.fail : retrieve, generate }));
  if (scenario === "disconnected") assert.equal(result.errorCode, "LOCAL_UNAVAILABLE");
  else assert.equal(result.errorCode, null);
  if (budget) {
    assert.deepEqual(result.sourceVersions, [{ id: version.id, version: 1 }]);
    assert.equal(result.sources.length, 3);
    assert.deepEqual(new Set(result.sources.map(s => s.chunkId)), new Set(version.chunks.map(c => c.id)));
  }
  if (scenario === "superseded") {
    const newer = await db.knowledgeVersion.create({ data: {
      documentId: doc.id, version: 2, status: "APPROVED", createdBy: "qa", body: { question, answer: "Mở cửa lúc 9h." },
    } });
    await activate(newer.id);
  }
  const callback = result.errorCode
    ? { ...env, status: "FAILED", sources: [], error: { code: result.errorCode, message: result.reason } }
    : { ...env, status: "SUCCEEDED", result,
      sources: budget ? [{ id: version.id, version: 1, pageId }] :
        result.sources.map(({ id, version, pageId }) => ({ id, version, pageId })) };
  const [receipt, replay] = await Promise.all([finalizeContractJob(db, callback), finalizeContractJob(db, callback)]);
  assert.deepEqual(replay, receipt);
  assert.equal(receipt.status, ["superseded", "disconnected"].includes(scenario) ? "FAILED" : "SUCCEEDED");
  if (scenario === "superseded") assert.equal(receipt.answer.errorCode, "SOURCE_CHANGED");
  assert.deepEqual(await runAnswerStep(db, step, assert.fail), { requestId, duplicate: true });
  assert.equal(await db.workflowAttempt.count({ where: { jobId } }), 1);
  return doc.id;
}

async function prepareDecision({ pageId, rows, webhook }, channel, scenario) {
  assert.equal(rows.length, 1);
  const { id } = rows[0];
  // Even a falsely benign model assessment must not authorize a crisis reply.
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
  return { decision, docId };
}

async function check(t, channel, mode, scenario) {
  const context = await fixture(t, channel, mode, scenario);
  const { pageId, config, rows, webhook, clientFactory, sends, to } = context;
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
  const { decision, docId } = await prepareDecision(context, channel, scenario);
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
    assert.equal(decision.replyText, hours.answer);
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
  assert.deepEqual(sends, allowed ? [[channel, to, hours.answer]] : []);
  const row = await db.replyDecision.findUniqueOrThrow({ where: { id: decision.id } });
  const revoked = ["revoked-before-send", "disabled-before-send"].includes(scenario);
  const expected = allowed ? "SENT" : auto && revoked ? "SKIPPED" : null;
  assert.equal(row.sendStatus, expected);
  assert.equal(Boolean(row.externalReplyId), allowed);
  assert.equal(await db.facebookReply.count({ where: { pageId } }), Number(allowed && channel === "COMMENT"));
  assert.equal(await db.auditLog.count({ where: { action: "REPLY_ADVICE_DELIVERY", entityId: row.id } }), Number(allowed));
  t.diagnostic([row.decision, row.reason, row.sendStatus ?? "no queue", "mock sends=" + sends.length].join(" / "));
}

for (const changed of [false, true]) {
  test("Messenger AUTO budget / three quotes from one version / " + (changed ? "price changed" : "send once"),
    { skip }, async t => {
      const context = await fixture(t, "MESSENGER", "AUTO", "budget");
      const { decision, docId } = await prepareDecision(context, "MESSENGER", "budget");
      assert.equal(decision.decision, "READY_TO_SEND");
      const { sources } = decision.sourceSnapshot;
      assert.equal(sources.length, 3);
      assert.equal(new Set(sources.map(s => s.id)).size, 1);
      for (const [name, price] of drinks) {
        assert.ok(sources.some(s => s.documentId === docId && s.quote.includes(name + " giá " + price)));
        assert.ok(decision.replyText.toLowerCase().includes(name.toLowerCase() + " " + price));
      }
      if (changed) {
        // The IDs and version remain valid. Verify the actual quoted price
        // again after the gate, before even opening a Meta client.
        const coffee = sources.find(s => s.quote.includes("29.000đ"));
        await db.knowledgeChunk.update({ where: { id: coffee.chunkId },
          data: { text: coffee.excerpt.replace("29.000đ", "59.000đ") } });
      }
      const send = () => sendAdvice(db, decision.id, { clientFactory: context.clientFactory });
      assert.equal((await send()).status, changed ? "IGNORED" : "SENT");
      assert.equal((await send()).status, "IGNORED");
      assert.equal(context.clientFactory.mock.callCount(), changed ? 0 : 1);
      assert.deepEqual(context.sends, changed ? [] : [["MESSENGER", context.to, decision.replyText]]);
      const row = await db.replyDecision.findUniqueOrThrow({ where: { id: decision.id } });
      assert.equal(row.sendStatus, changed ? "SKIPPED" : "SENT");
    });
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  for (const mode of ["OFF", "SEMI_AUTO", "AUTO"]) {
    for (const scenario of mode === "OFF" ? ["valid"] : scenarios) {
      test(`PHUC-AI07 ${channel} / ${mode} / ${scenario}`, { skip }, t => check(t, channel, mode, scenario));
    }
  }
}

test("A retired classifier can only provide context for a fresh human-reviewed clarification", { skip }, async t => {
  const context = await fixture(t, "MESSENGER", "AUTO", "missing");
  const { decision } = await prepareDecision(context, "MESSENGER", "missing");
  const { route } = await db.adviceInbound.findUniqueOrThrow({ where: { id: decision.adviceKey } });
  route.ai.telemetry.model = "qwen3:0.6b";
  await db.adviceInbound.update({ where: { id: decision.adviceKey }, data: { route } });
  const draft = await suggestReplyDecision(db, decision.id, {
    reviewer: "qa", expectedUpdatedAt: decision.updatedAt.toISOString(),
  }, {
    generate: async ({ requestId, task, schema }) => {
      assert.ok(!schema.properties.reply.enum.includes("A1"));
      return inference(requestId, task, { reply: "VERIFY" });
    },
  });
  assert.equal(draft.sourceSnapshot.reviewDraft, "VERIFY");
  assert.equal(draft.sendStatus, null);
  assert.equal(draft.status, "PENDING");
  assert.equal(context.clientFactory.mock.callCount(), 0);
});

for (const regenerate of [false, true]) {
  test("Missing evidence gives a manual clarification, then " +
    (regenerate ? "a fresh grounded draft" : "an explicitly confirmed reply"), { skip }, async t => {
    const context = await fixture(t, "MESSENGER", "AUTO", "missing");
    const { decision, docId } = await prepareDecision(context, "MESSENGER", "missing");
    const version = row => ({ reviewer: "qa", expectedUpdatedAt: row.updatedAt.toISOString() });
    const suggest = (row, sufficient) => suggestReplyDecision(db, row.id, version(row), {
      generate: async ({ schema, requestId, task }) => {
        const options = schema.properties.reply.enum;
        const reply = options.includes("INSUFFICIENT") ? sufficient ? "A1" : "INSUFFICIENT" : options[0];
        return inference(requestId, task, { reply });
      },
    });
    const send = row => reviewAndSendReply(db, row.id,
      { ...version(row), confirmSend: true, replyText: row.replyText }, { clientFactory: context.clientFactory });
    const draft = await suggest(decision, false);
    assert.ok(draft.sourceSnapshot.reviewDraft);
    assert.deepEqual(draft.sourceSnapshot.sources, []);
    assert.doesNotMatch(draft.replyText, /7h|21h/);
    assert.equal(draft.sendStatus, null);
    assert.equal(draft.status, "PENDING");
    assert.equal(context.clientFactory.mock.callCount(), 0);
    if (!regenerate) {
      assert.equal((await send(draft)).sendStatus, "SENT");
      assert.deepEqual(context.sends, [["MESSENGER", context.to, draft.replyText]]);
    } else {
      const fresh = await suggest(draft, true);
      assert.equal(fresh.sourceSnapshot.reviewDraft, undefined);
      assert.equal(fresh.replyText, hours.answer);
      assert.equal(fresh.sourceSnapshot.sources[0].documentId, docId);
      await db.knowledgeDocument.update({ where: { id: docId }, data: { archivedAt: new Date() } });
      await assert.rejects(send(draft), { status: 409 });
      await assert.rejects(send(fresh), { status: 409 });
      assert.equal(context.clientFactory.mock.callCount(), 0);
    }
  });
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  for (const revoke of [false, true]) {
    test(`Reviewer knowledge suggestion / ${channel} / ${revoke ? "source withdrawn" : "edit and send"}`, { skip }, async t => {
      const context = await fixture(t, channel, "SEMI_AUTO", "valid");
      const { decision, docId } = await prepareDecision(context, channel, "valid");
      const { clientFactory, sends, to } = context;

      // The reviewer must get the newly approved FAQ, not the original workflow reply.
      const answer = "Quán mở cửa từ 8h đến 22h.";
      const version = await db.knowledgeVersion.create({ data: {
        documentId: docId, version: 2, status: "APPROVED", createdBy: "qa",
        body: { question: hours.question, answer },
        chunks: { create: { text: answer, ordinal: 0, locator: "FAQ" } },
      } });
      await db.knowledgeDocument.update({ where: { id: docId }, data: { activeVersionId: version.id } });
      const generate = t.mock.fn(async ({ requestId, task }) => inference(requestId, task, { reply: "A1" }));
      const draft = await suggestReplyDecision(db, decision.id, {
        reviewer: "qa", expectedUpdatedAt: decision.updatedAt.toISOString(),
      }, { generate });
      assert.equal(generate.mock.callCount(), 1);
      assert.equal(draft.sourceSnapshot.sources[0].id, version.id);
      assert.equal(draft.replyText, answer);
      assert.equal(draft.decision, "PENDING_APPROVAL");
      assert.equal(draft.status, "PENDING");
      assert.equal(draft.sendStatus, null);
      assert.ok(draft.updatedAt > decision.updatedAt);
      assert.equal((await sendAdvice(db, draft.id, { clientFactory })).status, "IGNORED");

      const edited = "Dạ, quán mở cửa từ 8h đến 22h ạ.";
      const send = row => reviewAndSendReply(db, row.id, {
        reviewer: "qa", confirmSend: true, replyText: edited, expectedUpdatedAt: row.updatedAt.toISOString(),
      }, { clientFactory });
      await assert.rejects(send(decision), { status: 409 });
      assert.equal(clientFactory.mock.callCount(), 0);
      if (revoke) {
        await db.knowledgeDocument.update({ where: { id: docId }, data: { archivedAt: new Date() } });
        await assert.rejects(send(draft), { status: 409 });
      } else {
        assert.equal((await send(draft)).sendStatus, "SENT");
      }
      const stored = await db.replyDecision.findUniqueOrThrow({ where: { id: draft.id } });
      assert.equal(stored.status, revoke ? "PENDING" : "APPROVED");
      assert.equal(stored.sendStatus, revoke ? null : "SENT");
      assert.equal(stored.replyText, revoke ? answer : edited);
      assert.equal(clientFactory.mock.callCount(), revoke ? 0 : 1);
      assert.deepEqual(sends, revoke ? [] : [[channel, to, edited]]);
    });
  }
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  for (const [mode, scenario, expected] of [
    ["AUTO", "approved", "SENT"],
    ["SEMI_AUTO", "approved", "SENT"],
    ["SEMI_AUTO", "edited URL", "FAILED"],
    ["AUTO", "revoked during Meta check", "FAILED"],
    ["AUTO", "lost acknowledgement", "UNCERTAIN"],
  ]) {
    if (channel === "COMMENT" && scenario === "edited URL") continue;
    test(`Menu delivery / ${channel} / ${mode} / ${scenario}`, { skip }, async t => {
      const context = await fixture(t, channel, mode, "menu");
      const { decision, docId } = await prepareDecision(context, channel, "menu");
      assert.equal(decision.replyText, menu.answer);
      let draft = decision;
      if (mode === "SEMI_AUTO") {
        assert.equal(decision.sendStatus, null);
        if (scenario === "edited URL") draft = await editReplyDecision(db, decision.id, {
          replyText: menu.answer.replace("cc3c827dc8", "0123456789"), editor: "qa",
          expectedUpdatedAt: decision.updatedAt.toISOString(),
        });
        await reviewReplyDecision(db, decision.id, {
          approve: true, confirmSend: true, reviewer: "qa", expectedUpdatedAt: draft.updatedAt.toISOString(),
        });
      }
      const clientFactory = () => {
        const client = context.clientFactory();
        client.sendMenu = async (to, { imageUrl, caption }, beforeSend) => {
          await beforeSend();
          await client.sendMessage(to, caption);
          await beforeSend();
          return client.sendMessage(to, { imageUrl });
        };
        if (scenario === "revoked during Meta check") client.identity = async () =>
          db.knowledgeDocument.update({ where: { id: docId }, data: { archivedAt: new Date() } });
        if (scenario === "lost acknowledgement") {
          const method = channel === "COMMENT" ? "reply" : "sendMenu";
          const send = client[method];
          client[method] = async (...args) => { await send(...args); throw new Error("timeout"); };
        }
        return client;
      };
      const send = () => sendAdvice(db, decision.id, { clientFactory });
      const attempts = await Promise.all([send(), send()]);
      assert.deepEqual(attempts.map(r => r.status).sort(), ["IGNORED", expected].sort());
      assert.equal((await send()).status, "IGNORED");
      assert.equal(context.clientFactory.mock.callCount(), 1);
      assert.deepEqual(context.sends, expected === "FAILED" ? [] : channel === "COMMENT"
        ? [[channel, context.to, menu.answer]]
        : [[channel, context.to, menu.answer.slice(0, -imageUrl.length).trimEnd()], [channel, context.to, { imageUrl }]]);
      const row = await db.replyDecision.findUniqueOrThrow({ where: { id: decision.id } });
      assert.equal(row.sendStatus, expected);
      assert.equal(row.replyText, draft.replyText);
      if (channel === "COMMENT") {
        const reservation = await db.facebookReply.findFirstOrThrow({ where: { pageId: context.pageId } });
        assert.equal(reservation.text, draft.replyText);
        assert.equal(reservation.status, expected);
      }
    });
  }
}

for (const channel of ["COMMENT", "MESSENGER"]) {
  test(`Fast AUTO worker / ${channel} / one delivery despite competing polls`, { skip }, async t => {
    const { pageId, rows, webhook, clientFactory, sends, to } = await fixture(t, channel, "AUTO", "valid");
    const id = rows[0].id;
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
    assert.deepEqual(sends, [[channel, to, hours.answer]]);
    assert.equal(clientFactory.mock.callCount(), 1);
  });
}
