import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/prisma.js";
import { knowledgeScope } from "../src/services/knowledge.js";
import { reportInput, reportCsv } from "../src/services/insights.js";

test("BAO-WF02 keeps legacy aggregates marked as potentially mixed in CSV", () => {
  const csv = reportCsv({ input: { campaign: { name: "Legacy" }, period: {}, metrics: { negativeRate: 25 } } });
  assert.match(csv, /Báo cáo cũ có thể gộp/);
  assert.match(csv, /"negativeRate","25"/);
  assert.doesNotMatch(csv, /simulatorNegativeRate/);
});

test("BAO-WF02 reportInput isolates the current Page, simulator, deleted and out-of-period activity",
  { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
    const campaignId = randomUUID(), pageId = knowledgeScope();
    const from = new Date("2025-12-01T00:00:00+07:00"), to = new Date("2025-12-02T00:00:00+07:00");
    const read = () => reportInput(campaignId, from.toISOString(), to.toISOString());
    const post = (target, pageId, at = from) => prisma.post.create({ data: {
      campaignId, topic: "fixture", createdAt: at, status: "PUBLISHED", publishedAt: at,
      schedule: { create: { target, pageId, status: "PUBLISHED", scheduledAt: at, publishedAt: at,
        contentHash: "fixture", externalPostId: target === "FACEBOOK" ? randomUUID() : null } },
    } });
    const comment = (postId, source, pageId, sentiment, overrides = {}) => ({
      postId, source, pageId, sentiment, author: "fixture", text: "fixture",
      createdAt: from, analysisStatus: "DONE", ...overrides,
    });
    await prisma.campaign.create({ data: { id: campaignId, name: campaignId } });
    try {
      const main = await post("FACEBOOK", pageId);
      const other = await post("FACEBOOK", randomUUID());
      const demo = await post("SIMULATOR", null);
      await post("FACEBOOK", pageId, to);
      await prisma.comment.createMany({ data: [
        comment(demo.id, "SIMULATOR", null, "CRISIS"),
        comment(main.id, "SIMULATOR", pageId, "NEGATIVE"),
        comment(other.id, "FACEBOOK", randomUUID(), "NEGATIVE"),
        comment(main.id, "FACEBOOK", pageId, "NEGATIVE", { remoteDeleted: true }),
        comment(main.id, "FACEBOOK", pageId, "CRISIS", { createdAt: to }),
        comment(main.id, "FACEBOOK", pageId, "NEUTRAL", { analysisStatus: "PENDING" }),
      ] });
      const first = await read();
      assert.equal(first.metrics.negativeRate, null);
      assert.equal(first.metrics.simulatorNegativeRate, 100);
      await prisma.comment.createMany({ data: [
        comment(main.id, "FACEBOOK", pageId, "NEGATIVE"),
        comment(main.id, "FACEBOOK", pageId, "POSITIVE"),
      ] });
      const input = await read();
      assert.deepEqual(input.commentSources, { FACEBOOK: 3, SIMULATOR: 2 });
      assert.equal(input.metrics.createdPosts, 1);
      assert.equal(input.metrics.publishedPosts, 1);
      assert.equal(input.metrics.simulatorPublishedPosts, 1);
      assert.equal(input.metrics.analyzedComments, 2);
      assert.equal(input.metrics.negativeRate, 50);
      assert.equal(input.metrics.simulatorAnalyzedComments, 2);
      assert.equal(input.metrics.simulatorNegativeRate, 100);
      const csv = reportCsv({ input });
      assert.match(csv, /"negativeRate","50"/);
      assert.match(csv, /"simulatorNegativeRate","100"/);
      assert.match(csv, /Facebook và giả lập tách riêng/);
    } finally {
      await prisma.post.deleteMany({ where: { campaignId } });
      await prisma.campaign.delete({ where: { id: campaignId } });
    }
  });
