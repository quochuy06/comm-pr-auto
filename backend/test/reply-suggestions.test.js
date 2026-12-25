import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "../src/prisma.js";
import { classifyAdvice } from "../src/services/adviceClassification.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { aiError, QWEN } from "../src/services/localAI.js";
import { gateAdvice, queueAdviceInbound, routeAdvice, sendAdvice } from "../src/services/replyAdvice.js";
import { editReplyDecision, listReplyDecisions, reviewAndSendReply, suggestReplyDecision } from "../src/services/replyDecisions.js";

const skip = process.env.RUN_DB_TESTS !== "true";
const order = "Mình đặt một ly cà phê sữa, giao đến 751 Đường Thử Nghiệm, SĐT 0900000000.";
const privateData = /751|Đường Thử Nghiệm|0900000000/iu;
const edit = "Dạ, bạn chờ mình kiểm tra thêm một chút nhé.";
const version = row => ({ reviewer: "qa", expectedUpdatedAt: row.updatedAt.toISOString() });
const inference = ({ requestId, task }, result) => ({
  result, needsHuman: false,
  telemetry: { requestId, task, provider: "ollama", model: QWEN,
    status: "SUCCEEDED", latencyMs: 20, errorCode: null },
});

async function fixture(t, { crisis = false } = {}) {
  const pageId = randomUUID(), remoteId = randomUUID(), senderId = randomUUID();
  const channel = "MESSENGER", incomingAt = new Date();
  const text = crisis ? "Khách bị ngộ độc phải nhập viện." : order;
  const original = process.env;
  process.env = { ...original, REPLY_ADVICE_ENABLED: "true", HYBRID_AI_PROVIDER: "ollama",
    HYBRID_AI_ALLOW_CLOUD: "false" };
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected HTTP request"));
  t.after(async () => {
    process.env = original;
    const requests = await db.adviceInbound.findMany({ where: { pageId }, select: { id: true } });
    const decisions = await db.replyDecision.findMany({ where: { pageId }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: [...requests, ...decisions].map(r => r.id) } } });
    await db.replyDecision.deleteMany({ where: { pageId } });
    await db.adviceInbound.deleteMany({ where: { pageId } });
    await db.workflowJob.deleteMany({ where: { kind: "knowledge.answer", entityId: { in: requests.map(r => r.id) } } });
    await db.automationChannel.deleteMany({ where: { pageId } });
    assert.equal(fetch.mock.callCount(), 0);
  });
  await db.automationChannel.create({ data: {
    pageId, channel, mode: "AUTO", updatedAt: new Date(+incomingAt - 2 * 86400000),
  } });
  await queueAdviceInbound(db, { pageId, channel, remoteId, senderId, incomingAt, text, stage: "CLASSIFY" });
  const { id } = await db.adviceInbound.findFirstOrThrow({ where: { pageId } });
  const labels = crisis
    ? { sentiment: "CRISIS", intent: "COMPLAINT", risk: "HIGH", sensitive: true }
    : { sentiment: "NEUTRAL", intent: "PURCHASE", risk: "MEDIUM", sensitive: true };
  const classified = await classifyAdvice(db, id, channel, {
    classify: input => classifyInbound(input, async request => inference(request, labels)),
  });
  assert.equal(classified.assessment.canLookup, false);
  assert.equal(classified.assessment.risk, labels.risk);
  const dispatch = t.mock.fn();
  assert.equal((await routeAdvice(db, id, dispatch)).jobId, null);
  assert.equal(dispatch.mock.callCount(), 0);
  const decision = await gateAdvice(db, id);
  assert.equal(decision.decision, "NEEDS_HUMAN");
  assert.equal(decision.replyText, null);
  assert.equal(decision.sendStatus, null);

  const generate = t.mock.fn(async request => {
    const { task, mode, prompt, schema } = request;
    assert.equal(task, "knowledge.answer");
    assert.equal(mode, "SEMI_AUTO");
    assert.doesNotMatch(prompt, privateData);
    return inference(request, { reply: schema.properties.reply.enum[0] });
  });
  const sends = [];
  const clientFactory = t.mock.fn(() => ({
    pageId, identity: async () => {},
    incomingMessage: async () => ({
      id: remoteId, message: text, created_time: incomingAt.toISOString(),
      from: { id: senderId }, to: { data: [{ id: pageId }] },
    }),
    sendMessage: async (to, body) => { sends.push({ to, body }); return randomUUID(); },
  }));
  const read = () => db.replyDecision.findUniqueOrThrow({ where: { id: decision.id } });
  const send = (row, replyText = row.replyText, confirmSend = true) =>
    reviewAndSendReply(db, row.id, { ...version(row), confirmSend, replyText }, { clientFactory });
  async function draft() {
    const row = await suggestReplyDecision(db, decision.id, version(decision), { generate });
    assert.equal(generate.mock.callCount(), 1);
    assert.equal(row.status, "PENDING");
    assert.equal(row.decision, "PENDING_APPROVAL");
    assert.equal(row.sendStatus, null);
    assert.ok(row.replyText?.trim());
    assert.doesNotMatch(row.replyText, privateData);
    assert.equal((await read()).replyText, row.replyText);
    // Even in AUTO, the worker must not pick up an unapproved suggestion.
    assert.equal((await sendAdvice(db, row.id, { clientFactory })).status, "IGNORED");
    assert.equal(clientFactory.mock.callCount(), 0);
    return row;
  }
  return { decision, draft, generate, clientFactory, read, send, senderId, sends };
}

for (const edited of [false, true]) {
  test("Reviewer sends a Messenger suggestion " + (edited ? "after editing" : "as written"), { skip }, async t => {
    const { draft, read, send, senderId, sends } = await fixture(t);
    const row = await draft();
    const reply = edited ? edit : row.replyText;
    if (edited) assert.notEqual(reply, row.replyText);
    assert.equal((await send(row, reply)).sendStatus, "SENT");
    const saved = await read();
    assert.equal(saved.status, "APPROVED");
    assert.equal(saved.reviewedBy, "qa");
    assert.equal(saved.replyText, reply);
    assert.equal(saved.sendStatus, "SENT");
    assert.ok(saved.externalReplyId);
    assert.deepEqual(sends, [{ to: senderId, body: reply }]);
  });
}

test("Two simultaneous confirmations deliver the suggested text only once", { skip }, async t => {
  const { draft, read, send, clientFactory, senderId, sends } = await fixture(t);
  const row = await draft();
  const attempts = await Promise.allSettled([send(row), send(row)]);
  assert.ok(attempts.some(r => r.status === "fulfilled" && r.value.sendStatus === "SENT"));
  for (const attempt of attempts) {
    if (attempt.status === "rejected") assert.equal(attempt.reason.status, 409);
  }
  assert.equal((await read()).sendStatus, "SENT");
  assert.equal(clientFactory.mock.callCount(), 1);
  assert.deepEqual(sends, [{ to: senderId, body: row.replyText }]);
});

test("Sending requires confirmation of the exact draft version", { skip }, async t => {
  const { draft, read, send, clientFactory } = await fixture(t);
  const row = await draft();
  await assert.rejects(send(row, row.replyText, false), { status: 400 });
  await editReplyDecision(db, row.id, { ...version(row), editor: "second-reviewer", replyText: edit });
  await assert.rejects(send(row), { status: 409 });
  const saved = await read();
  assert.equal(saved.replyText, edit);
  assert.equal(saved.status, "PENDING");
  assert.equal(saved.sendStatus, null);
  assert.equal(clientFactory.mock.callCount(), 0);
});

test("AI failure leaves the original decision pending without a reply", { skip }, async t => {
  const { decision, read } = await fixture(t);
  const generate = t.mock.fn(async () => { throw aiError("LOCAL_TIMEOUT"); });
  await assert.rejects(suggestReplyDecision(db, decision.id, version(decision), { generate }));
  assert.equal(generate.mock.callCount(), 1);
  const saved = await read();
  assert.equal(saved.status, "PENDING");
  assert.equal(saved.decision, "NEEDS_HUMAN");
  assert.equal(saved.replyText, null);
  assert.equal(saved.sendStatus, null);
});

test("Requesting another acknowledgement excludes the previous choice and invalidates its version", { skip }, async t => {
  const { draft, generate, send, clientFactory } = await fixture(t);
  const first = await draft();
  const second = await suggestReplyDecision(db, first.id, version(first), { generate });
  assert.notEqual(second.replyText, first.replyText);
  assert.equal(second.sendStatus, null);
  await assert.rejects(send(first), { status: 409 });
  const invalid = request => inference(request, { reply: "Không thuộc danh sách gợi ý" });
  await assert.rejects(suggestReplyDecision(db, first.id, version(second), { generate: invalid }));
  assert.equal(clientFactory.mock.callCount(), 0);
});

test("A crisis cannot enter the quick suggestion or send flow", { skip }, async t => {
  const { decision, generate, read, send, clientFactory } = await fixture(t, { crisis: true });
  await assert.rejects(suggestReplyDecision(db, decision.id, version(decision), { generate }), { status: 409 });
  await assert.rejects(send(decision, edit), { status: 409 });
  assert.equal(generate.mock.callCount(), 0);
  assert.equal(clientFactory.mock.callCount(), 0);
  assert.equal((await read()).decision, "NEEDS_HUMAN");
});

test("The Messenger window is checked again after a suggestion is displayed", { skip }, async t => {
  const { draft, read, send, clientFactory } = await fixture(t);
  const row = await draft();
  await db.adviceInbound.update({ where: { id: row.adviceKey }, data: { incomingAt: new Date(Date.now() - 86400001) } });
  await assert.rejects(send(row), { status: 409 });
  assert.equal((await read()).sendStatus, null);
  assert.equal(clientFactory.mock.callCount(), 0);
});

test("AI cannot overwrite a newer draft, or turn a reviewer edit into automatic permission", { skip }, async t => {
  const { decision, read, send, clientFactory, generate } = await fixture(t);
  const delayed = async request => {
    await editReplyDecision(db, decision.id, { ...version(decision), editor: "qa", replyText: edit });
    return generate(request);
  };
  await assert.rejects(suggestReplyDecision(db, decision.id, version(decision), { generate: delayed }), { status: 409 });
  const newer = await read();
  assert.equal(newer.replyText, edit);
  await assert.rejects(send(newer), { status: 409 });
  assert.equal(clientFactory.mock.callCount(), 0);
});

test("The queue hides stale actions and keeps sender and routing data private", { skip }, async t => {
  const { decision, draft, send, clientFactory } = await fixture(t);
  const row = await draft();
  const list = async () => (await listReplyDecisions(db, { pageId: decision.pageId }))[0];
  const before = await list();
  assert.equal(before.suggestionKind, "ACKNOWLEDGEMENT");
  assert.equal(before.deliveryBlock, null);
  assert.deepEqual(Object.keys(before.advice).sort(), ["createdAt", "incomingAt"]);
  await assert.rejects(send(row, "Gọi lại 0900000000 nhé."), { status: 400 });
  await db.automationChannel.updateMany({ where: { pageId: decision.pageId }, data: { version: { increment: 1 } } });
  const stale = await list();
  assert.equal(stale.suggestionKind, null);
  assert.ok(stale.deliveryBlock);
  await assert.rejects(send(row), { status: 409 });
  assert.equal(clientFactory.mock.callCount(), 0);
});
