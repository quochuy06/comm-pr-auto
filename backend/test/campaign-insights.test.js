import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/prisma.js";
import { repurposeInput, repurposeContext, assertCurrentRepurpose } from "../src/services/repurpose.js";
import { knowledgeScope } from "../src/services/knowledge.js";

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
