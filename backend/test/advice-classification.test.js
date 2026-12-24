import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "../src/prisma.js";
import { classifyAdvice } from "../src/services/adviceClassification.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { adviceCandidates, queueAdviceInbound, gateAdvice, routeAdvice } from "../src/services/replyAdvice.js";
import { claimContractJob } from "../src/services/workflowRuntime.js";

const telemetry = (requestId, task) => ({
  requestId, task, model: "qwen3:4b-instruct", provider: "ollama", latencyMs: 15, errorCode: null,
});

const skip = process.env.RUN_DB_TESTS !== "true";
test("PHUC-AI03: two channels, three modes, one ID from classification through the queue", { skip }, async () => {
  const previous = process.env.REPLY_ADVICE_ENABLED;
  process.env.REPLY_ADVICE_ENABLED = "true";
  const pageId = randomUUID();
  const question = "Quán mở cửa lúc mấy giờ?";
  const reply = "Quán mở cửa lúc 7 giờ.";
  const jobs = [];
  let post;
  try {
    post = await db.post.create({ data: { topic: "QA", headline: "QA", content: "QA", status: "PUBLISHED" } });
    const doc = await db.knowledgeDocument.create({ data: { pageId, title: "Giờ mở cửa" } });
    const version = await db.knowledgeVersion.create({ data: {
      documentId: doc.id, version: 1, status: "APPROVED", body: {}, createdBy: "qa",
      chunks: { create: { ordinal: 0, locator: "FAQ", text: reply } },
    }, include: { chunks: true } });
    await db.knowledgeDocument.update({ where: { id: doc.id }, data: { activeVersionId: version.id } });
    const ref = { id: version.id, version: 1 };
    const source = { ...ref, pageId, documentId: doc.id, title: doc.title,
      chunkId: version.chunks[0].id, locator: "FAQ", excerpt: reply };
    for (const channel of ["COMMENT", "MESSENGER"]) {
      const key = { pageId_channel: { pageId, channel } };
      for (const mode of ["OFF", "SEMI_AUTO", "AUTO"]) {
        const remoteId = randomUUID();
        await db.automationChannel.upsert({ where: key, create: { pageId, channel, mode },
          update: { mode, version: { increment: 1 } } });
        const comment = channel === "COMMENT" && await db.comment.create({ data: {
          postId: post.id, author: "qa", text: question, pageId, externalId: remoteId, source: "FACEBOOK",
          analysisStatus: "DONE", autoReplyEligible: true, risk: "LOW",
        } });
        const stage = comment ? "COMMENT_TRIAGE" : "CLASSIFY";
        await queueAdviceInbound(db, {
          pageId, channel, remoteId, incomingAt: new Date(Date.now() + 1000), stage, text: question,
          ...(comment ? { commentId: comment.id } : { senderId: "91" }),
        });
        const row = await db.adviceInbound.findFirst({ where: { pageId, remoteId } });
        if (mode === "OFF") {
          assert.equal(row, null);
          continue;
        }
        const { id } = row;
        const candidate = (await adviceCandidates(db, stage, channel)).find(c => c.id === id);
        assert.deepEqual(candidate, { id, requestId: id });
        let calls = 0;
        const classify = input => {
          calls++;
          assert.deepEqual(input, { requestId: id, channel, mode, text: question });
          return classifyInbound(input, async () => ({
            result: channel === "MESSENGER" && mode === "AUTO" ? { label: "FAQ" } :
              { risk: "LOW", sentiment: "NEUTRAL", intent: "INFORMATION", sensitive: false,
              ...(comment ? { issueType: "INFORMATION" } : {}) },
            telemetry: telemetry(id, "community.classify"), needsHuman: false,
          }));
        };
        await Promise.all([1, 2].map(() => classifyAdvice(db, id, channel, { classify })));
        assert.equal(calls, 1);
        const replay = await classifyAdvice(db, id, channel, { classify });
        assert.equal(replay.duplicate, true);
        assert.equal(replay.assessment.canLookup, true);
        let dispatches = 0;
        const dispatch = async (_db, jobId, webhook) => {
          dispatches++;
          jobs.push(jobId);
          assert.equal(webhook, "draft-answer");
          const { envelope, attempt } = await claimContractJob(db, jobId, "qa");
          assert.equal(envelope.context.requestId, id);
          assert.equal(envelope.correlationId, id);
          assert.equal(envelope.context.channel, channel);
          assert.equal(envelope.pageId, pageId);
          // Simulate the n8n answer receipt, never dispatch a network request.
          const result = {
            requestId: id, status: "SUFFICIENT", reply, review: { grounded: true, reason: "QA" },
            sourceVersions: [ref], sources: [source], telemetry: telemetry(id, "knowledge.answer"),
            needsHuman: false, errorCode: null,
          };
          await db.workflowAttempt.update({ where: { id: attempt.id }, data: { receipt: {
            status: "SUCCEEDED", jobId, attemptId: attempt.id, result, sources: [{ ...ref, pageId }],
          } } });
          await db.workflowJob.update({ where: { id: jobId }, data: { status: "SUCCEEDED" } });
        };
        await Promise.all([1, 2].map(() => routeAdvice(db, id, dispatch)));
        assert.equal(dispatches, 1);
        const record = await gateAdvice(db, id);
        assert.equal(record.adviceKey, id);
        assert.equal(record.replyText, reply);
        assert.equal(record.decision, mode === "AUTO" ? "READY_TO_SEND" : "PENDING_APPROVAL");
        assert.equal(record.sendStatus, mode === "AUTO" ? "PENDING" : null);
        assert.equal(record.sourceSnapshot.requestId, id);
        assert.equal(record.sourceSnapshot.classification.intent, "INFORMATION");
        assert.equal(record.sourceSnapshot.classificationTelemetry.requestId, id);
        assert.equal(record.sourceSnapshot.answerTelemetry.requestId, id);
        assert.deepEqual(record.sourceSnapshot.sources, [source]);
        assert.equal(await gateAdvice(db, id), null);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.REPLY_ADVICE_ENABLED;
    else process.env.REPLY_ADVICE_ENABLED = previous;
    const records = await db.replyDecision.findMany({ where: { pageId }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: records.map(r => r.id) } } });
    await db.replyDecision.deleteMany({ where: { pageId } });
    await db.adviceInbound.deleteMany({ where: { pageId } });
    await db.automationChannel.deleteMany({ where: { pageId } });
    await db.workflowJob.deleteMany({ where: { id: { in: jobs } } });
    await db.knowledgeDocument.deleteMany({ where: { pageId } });
    if (post) await db.post.delete({ where: { id: post.id } });
    await db.$disconnect();
  }
});
