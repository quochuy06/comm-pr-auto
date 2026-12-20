import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import prisma from "../src/prisma.js";
import insights from "../src/routes/insightRoutes.js";
import { handleN8nCallback } from "../src/controllers/approvalController.js";
import { contentHash } from "../src/services/imageReview.js";
import { repurposeInput, assertCurrentRepurpose } from "../src/services/repurpose.js";
import { updateBrandVoice } from "../src/services/retrieval.js";

function fixture() {
  const source = { id: "post", campaignId: null, status: "APPROVED", approvedBy: "reviewer",
    topic: "Giờ mở cửa", headline: "Giờ mở cửa", content: "Mở từ 7 giờ", platform: "Facebook",
    imagePrompt: "Cửa quán", bannerUrl: "/media/abc.jpg", imageStatus: "VERIFIED" };
  let voice = null;
  const db = {
    $transaction: fn => fn(db),
    $queryRaw: async () => [],
    post: { findUniqueOrThrow: async () => source, findUnique: async () => source },
    brandVoice: { findUnique: async () => voice, create: async ({ data }) => (voice = { version: 1, ...data }) },
  };
  return { source, db };
}

for (const change of [{ style: "Câu ngắn" }, { forbidden: "Không hứa giảm giá" }]) {
  test("BAO-WF01 invalidates pending drafts on first save of " + Object.keys(change)[0], async () => {
    const { db, source } = fixture();
    const input = await repurposeInput(db, source.id);
    const artifact = { kind: "repurpose", sourcePostId: source.id, input };
    const first = await updateBrandVoice(db, { tone: input.tone, version: input.voiceVersion, ...change });
    assert.equal(first.version, input.voiceVersion);
    await assert.rejects(assertCurrentRepurpose(db, artifact), { status: 409 });
    await assertCurrentRepurpose(db, { ...artifact, input: await repurposeInput(db, source.id) });
  });
}

test("BAO-WF01 cited variant survives the image workflow and still requires human approval", async t => {
  const { db, source } = fixture();
  const groundedSources = [{ id: "hours", version: 2 }];
  source.contentReview = { groundedSources, knowledgeStatus: "SUFFICIENT" };
  db.$queryRaw = async () => groundedSources;
  const artifact = { id: "a", kind: "repurpose", status: "APPROVED", sourcePostId: source.id,
    input: await repurposeInput(db, source.id),
    result: { variants: [{ platform: "Facebook", headline: "Giờ mở cửa", content: "Mở lúc 7 giờ" }] } };
  db.workflowArtifact = { findUniqueOrThrow: async () => artifact, update: async () => {} };
  db.auditLog = { create: async () => {} };
  db.post.create = async ({ data }) => ({ id: "variant", ...data });
  t.mock.method(prisma, "$transaction", db.$transaction);
  const post = await new Promise((resolve, reject) => {
    const req = { method: "POST", url: "/artifacts/a/variants/0", user: { role: "EDITOR", email: "test@example.invalid" } };
    insights.handle(req, { json: response => resolve(response.data) }, err => reject(err || new Error("Route not found")));
  });
  assert.deepEqual(post.contentReview.groundedSources, groundedSources);
  assert.equal(post.contentReview.safe, false);
  assert.equal(post.contentReview.grounded, false);

  // Run the actual n8n transformation and callback nodes with a successful vision fixture.
  const workflow = JSON.parse(readFileSync(new URL("../../n8n/workflows/hoang-02-image.json", import.meta.url)));
  const run = (name, $json) => {
    const code = workflow.nodes.find(n => n.name === name).parameters.jsCode;
    return vm.runInNewContext("(function(){" + code + "})()", { $json }).json;
  };
  const job = { id: "job", entityId: post.id, kind: "content", status: "RUNNING", mode: "REVIEW_IMAGE",
    imageAsset: { imageStatus: "VERIFIED", bannerUrl: post.bannerUrl, sha256: "image", contentHash: contentHash(post) } };
  const prepared = run("03b Preserve existing text", { jobId: job.id, entityId: post.id, context: post });
  prepared.result.bannerUrl = post.bannerUrl;
  prepared.result.imageReview = { verdict: "PASS", imageHash: "image", confidence: 1,
    subjectMatches: true, actionMatches: true, detailsMatch: true, contextMatches: true,
    reason: "Khớp nội dung", observed: "Cửa quán", missingElements: [] };
  const body = run("15 Build authenticated callback", prepared);
  const original = prisma.workflowJob.findUnique;
  t.after(() => { prisma.workflowJob.findUnique = original; });
  prisma.workflowJob.findUnique = async () => job;
  db.workflowJob = { findUnique: async () => job, updateMany: async () => ({ count: 1 }) };
  db.settings = { upsert: async () => ({ mode: "CONDITIONAL" }) };
  db.post.findUnique = async () => ({ ...post, latestJobId: job.id });
  let saved;
  db.post.updateMany = async ({ data }) => { saved = data; return { count: 1 }; };
  await handleN8nCallback({ params: { kind: "content" }, body }, { json: response => assert.equal(response.ignored, false) });
  assert.equal(saved.imageReviewStatus, "PASS");
  assert.equal(saved.status, "PENDING_APPROVAL");
  assert.equal(saved.approvedBy, null);
  assert.deepEqual(saved.contentReview.groundedSources, groundedSources);
});
