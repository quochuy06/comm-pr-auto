import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "../src/prisma.js";
import { createContractJob, claimContractJob, finalizeContractJob } from "../src/services/workflowRuntime.js";
import { runAnswerStep, waitingForAnswer } from "../src/services/answerWorkflow.js";

const skip = process.env.RUN_DB_TESTS !== "true";

async function fixture(t) {
  const requestId = randomUUID(), pageId = "wf-" + randomUUID();
  const job = await createContractJob(db, {
    contractVersion: 1, kind: "knowledge.answer", pageId, entityId: requestId,
    correlationId: requestId, versions: { input: 1, config: 1, content: 1 },
    context: { requestId, question: "Phí gửi xe?", channel: "MESSENGER" },
  });
  t.after(async () => {
    await db.adviceInbound.deleteMany({ where: { id: requestId } });
    await db.automationChannel.deleteMany({ where: { pageId } });
    await db.workflowJob.deleteMany({ where: { id: job.id } });
  });
  const { envelope, attempt } = await claimContractJob(db, job.id, "workflow-integration");
  await db.workflowAttempt.update({ where: { id: attempt.id }, data: { providerJobId: waitingForAnswer } });
  return { envelope, step: { jobId: job.id, attemptId: attempt.id, requestId, pageId } };
}

test("HUY-AI04 binds input to one attempt even on concurrent delivery and lost acknowledgment", { skip }, async t => {
  const { envelope, step } = await fixture(t);
  let calls = 0;
  const draft = async (_, input) => {
    calls++;
    assert.equal(input.question, envelope.context.question);
    await new Promise(resolve => setTimeout(resolve, 35));
    return { requestId: step.requestId, status: "INSUFFICIENT", reason: "Thiếu nguồn.", reply: null,
      review: { grounded: false, reason: "Thiếu nguồn." }, sources: [], sourceVersions: [], needsHuman: true, errorCode: null };
  };
  for (const field of ["requestId", "attemptId", "pageId", "jobId"])
    await assert.rejects(runAnswerStep(db, { ...step, [field]: randomUUID() }, draft), { status: 409 });
  const replies = await Promise.all([0, 1].map(() => runAnswerStep(db, { ...step, question: "thay đổi" }, draft)));
  const replay = await runAnswerStep(db, step, draft);
  assert.equal(calls, 1);
  assert.deepEqual(replay, replies.find(result => result.status));
  const callback = { ...envelope, status: "SUCCEEDED", result: replay, sources: [] };
  await assert.rejects(finalizeContractJob(db, { ...callback, context: { ...envelope.context, question: "khác" } }), { status: 409 });
  const first = await finalizeContractJob(db, callback);
  assert.deepEqual(await finalizeContractJob(db, callback), first);
  assert.deepEqual(await runAnswerStep(db, step, draft), { requestId: step.requestId, duplicate: true });
  assert.equal(first.result.needsHuman, true);
  assert.equal(calls, 1);
});

test("HUY-AI04 a channel disabled during dispatch never invokes the model", { skip }, async t => {
  const { envelope, step } = await fixture(t);
  const old = process.env.REPLY_ADVICE_ENABLED;
  t.after(() => {
    if (old === undefined) delete process.env.REPLY_ADVICE_ENABLED;
    else process.env.REPLY_ADVICE_ENABLED = old;
  });
  process.env.REPLY_ADVICE_ENABLED = "true";
  const { requestId, pageId, jobId } = step;
  await db.automationChannel.create({ data: { pageId, channel: "MESSENGER", mode: "OFF", version: 2 } });
  await db.adviceInbound.create({ data: {
    id: requestId, pageId, channel: "MESSENGER", remoteId: requestId, text: envelope.context.question,
    configVersion: 1, mode: "AUTO", stage: "REVIEW", incomingAt: new Date(), answerJobId: jobId,
  } });
  let calls = 0;
  const blocked = await runAnswerStep(db, step, async () => { calls++; });
  assert.equal(calls, 0);
  assert.equal(blocked.errorCode, "ADVICE_CONFIG_CHANGED");
  assert.equal(blocked.needsHuman, true);
  const receipt = await finalizeContractJob(db, { ...envelope, status: "FAILED", sources: [],
    error: { code: blocked.errorCode, message: blocked.reason } });
  assert.equal(receipt.status, "FAILED");
  assert.equal(receipt.answer.reply, null);
});
