import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/prisma.js";
import { repurposeInput, repurposeContext, assertCurrentRepurpose } from "../src/services/repurpose.js";
import { campaignMetrics } from "../src/services/campaignMetrics.js";
import { knowledgeScope } from "../src/services/knowledge.js";
import { reportCsv } from "../src/services/insights.js";

function isolated(name, run) {
  test(name, { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
    const rollback = new Error("discard transaction fixtures");
    await assert.rejects(prisma.$transaction(async db => {
      const campaign = await db.campaign.create({ data: { name: randomUUID() } });
      const post = await db.post.create({ data: { campaignId: campaign.id, topic: "Demo",
        headline: "Giờ mở cửa", content: "Mở từ 7 giờ", status: "APPROVED", approvedBy: "fixture" } });
      await run(db, post, knowledgeScope());
      throw rollback;
    }), error => { if (error !== rollback) throw error; return true; });
  });
}

isolated("BAO-WF01 uses Page-approved excerpts and rejects changed, archived or foreign sources and old voice", async (db, post, pageId) => {
  const voice = { pageId, tone: "Gần gũi", style: "Câu ngắn", forbidden: "Không thêm giá" };
  await db.brandVoice.upsert({ where: { id: "default" }, create: { id: "default", ...voice }, update: voice });
  const draft = await repurposeInput(db, post.id);
  assert.deepEqual(draft.groundedSources, []);
  const doc = await db.knowledgeDocument.create({ data: { pageId, title: "Giờ mở cửa" } });
  const version = await db.knowledgeVersion.create({ data: {
    documentId: doc.id, version: 1, status: "APPROVED", createdBy: "fixture", body: {},
    chunks: { create: [{ text: "Liên hệ tuyển dụng", ordinal: 0, locator: "Trang 1" },
      { text: "Quán mở cửa từ 7 giờ", ordinal: 1, locator: "Trang 2" }] },
  } });
  const change = data => db.knowledgeDocument.update({ where: { id: doc.id }, data });
  await change({ activeVersionId: version.id });
  const review = { knowledgeStatus: "SUFFICIENT", groundedSources: [{ id: version.id, version: 1 }] };
  await db.post.update({ where: { id: post.id }, data: { contentReview: review } });
  const artifact = { kind: "repurpose", sourcePostId: post.id, input: await repurposeInput(db, post.id) };
  const context = await repurposeContext(db, artifact);
  assert.equal(context.brandVoice.forbidden, voice.forbidden);
  assert.equal(context.sources[0].excerpt, "Quán mở cửa từ 7 giờ");
  assert.ok(!JSON.stringify(artifact.input).includes(context.sources[0].excerpt));
  const stale = () => assert.rejects(assertCurrentRepurpose(db, artifact), { status: 409 });
  await change({ archivedAt: new Date() }); await stale();
  await change({ archivedAt: null, pageId: "other" }); await stale();
  await change({ pageId, deletedAt: new Date() }); await stale();
  await change({ deletedAt: null });
  await db.brandVoice.update({ where: { id: "default" }, data: { version: { increment: 1 } } });
  await stale();
});

isolated("BAO-WF02 isolates campaign, Page and [from,to), retains unknowns, and counts a generation once", async (db, post, pageId) => {
  const from = new Date("2026-12-01T00:00:00+07:00"), to = new Date("2026-12-02T00:00:00+07:00");
  const read = () => campaignMetrics(db, post.campaignId, from, to);
  assert.equal((await read()).replyRate, null);
  for (const overrides of [{}, { createdAt: to }, { pageId: "other" }, { postId: randomUUID() }])
    await db.prOutbox.create({ data: { pageId, postId: post.id, publicationKey: randomUUID(), status: "SENT", createdAt: from, ...overrides } });
  const comment = await db.comment.create({ data: { postId: post.id, pageId, source: "FACEBOOK", author: "test", text: "test" } });
  for (const [channel, status] of [["COMMENT", "SENT"], ["COMMENT", "UNCERTAIN"], ["MESSENGER", "FAILED"]]) {
    await db.adviceInbound.create({ data: { pageId, channel, commentId: comment.id, remoteId: randomUUID(),
      text: "test", incomingAt: from, configVersion: 1, mode: "AUTO",
      replyDecision: { create: { pageId, channel, inboundText: "test", mode: "AUTO", decision: "READY_TO_SEND", sendStatus: status } } } });
  }
  const script = await db.workflowJob.create({ data: { kind: "video.script", entityId: post.id, contractSnapshot: { pageId } } });
  for (const provider of ["fal", "mock"]) {
    const job = await db.workflowJob.create({ data: { kind: "video.generate", entityId: randomUUID(), createdAt: from,
      status: "SUCCEEDED", contractSnapshot: { scriptJobId: script.id, pageId, provider } } });
    for (const verified of [true, false]) await db.videoSchedule.create({ data: {
      videoJobId: job.id, scheduledAt: from, status: verified ? "PUBLISHED" : "CANCELLED", pageId, publishAttemptedAt: from,
      externalVideoId: randomUUID(), verifiedAt: verified ? from : null,
    } });
  }
  const metrics = await read();
  assert.deepEqual(metrics, { prTotal: 1, prSent: 1, prFailed: 0, prUncertain: 0,
    videoJobs: 1, videoReady: 1, videoSchedules: 2, videoPublished: 1,
    replyTotal: 2, replySent: 1, replyFailed: 0, replyUncertain: 1, replyRate: 50 });
  const csv = reportCsv({ input: { campaign: { name: "  =test" }, period: { from, to }, metrics } });
  assert.ok(csv.includes("'  =test"));
  assert.match(csv, /"replyRate","50"/);
  assert.match(csv, /"videoPublished","1"/);
});
