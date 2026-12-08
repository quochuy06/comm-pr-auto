import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import db from "../src/prisma.js";
import { captureKnowledgeGaps, saveKnowledgeGapReport } from "../src/services/knowledgeGapReports.js";
import { summarizeKnowledgeGaps } from "../src/services/knowledgeGapMetrics.js";
import { createArtifact } from "../src/services/expansion.js";
import { syncFacebookMetrics, metricSyncCandidates } from "../src/services/facebookMetricSync.js";
import { collectFacebookMetrics, discoverFacebookPosts } from "../src/services/facebookCommunity.js";
import { reconciliationCandidates, inspectUncertainSend, confirmUncertainSend } from "../src/services/sendingReconciliation.js";
import { publicationHash } from "../src/services/expansion.js";
import { createFacebookClient, FacebookError } from "../src/services/facebook.js";

function runNode(file, name, json) {
  const workflow = JSON.parse(readFileSync(new URL(`../../n8n/workflows/${file}`, import.meta.url)));
  const code = workflow.nodes.find(node => node.name === name).parameters.jsCode;
  return new Function("$input", code)({ first: () => ({ json }), all: () => [{ json }] });
}
test("G3 adapter replies bind to parent and classify quota without returning provider messages", async () => {
  const client = createFacebookClient({ pageId: "123", token: "synthetic", version: "v26.0" }, async url => {
    assert.match(url, /123_456\/comments\?fields=id,message,from,created_time,parent/);
    return { ok: true, json: async () => ({ data: [], paging: { next: "access-bearing-url" } }) };
  });
  assert.deepEqual(await client.replies("123_456"), { comments: [], complete: false });
  const denied = createFacebookClient({ pageId: "123", token: "synthetic", version: "v26.0" }, async () => ({ ok: false, status: 429,
    json: async () => ({ error: { code: 613, message: "SENSITIVE_PROVIDER_TEXT" } }) }));
  await assert.rejects(denied.identity(), error => error.metadata.graphCode === 613 && !error.message.includes("SENSITIVE"));
});

test("G3 metrics skip imported posts and deduplicate an overlapping manual refresh", { skip: process.env.RUN_DB_TESTS !== "true", timeout: 10000 }, async () => {
  const pageId = "99812345013";
  const now = new Date();
  const posts = [];
  const importedId = `${pageId}_123`;
  const metrics = { reactions: 0, comments: 1, shares: null, views: null };
  try {
    const post = await db.post.create({ data: { topic: "Metrics", headline: "Test", content: "Test", status: "PUBLISHED" } });
    posts.push(post.id);
    const schedule = await db.postSchedule.create({ data: { postId: post.id, pageId, target: "FACEBOOK", status: "PUBLISHED",
      scheduledAt: now, publishedAt: now, attemptedAt: now, externalPostId: `${pageId}_456`, contentHash: "fixture" } });
    const client = { pageId, identity: async () => ({ pageId }), metrics: async () => metrics,
      publishedPosts: async () => ({ complete: true, posts: [{ id: importedId, from: { id: pageId }, created_time: now.toISOString() }] }) };
    await discoverFacebookPosts(db, client);
    const imported = await db.postSchedule.findUniqueOrThrow({ where: { externalPostId: importedId } });
    posts.push(imported.postId);
    assert.deepEqual(await metricSyncCandidates(db, pageId), [{ id: schedule.id }]);
    assert.equal((await syncFacebookMetrics(db, imported.id, pageId, { clientFactory: () => assert.fail("Imported post reached Meta") })).status, "IGNORED");

    // Both callers finish their external read before either one can save.
    let reads = 0;
    const ready = Promise.withResolvers();
    const concurrentClient = { ...client, metrics: async () => {
      if (++reads === 2) ready.resolve();
      await ready.promise;
      return metrics;
    } };
    const [workflow, manual] = await Promise.all([
      syncFacebookMetrics(db, schedule.id, pageId, { clientFactory: () => concurrentClient }),
      collectFacebookMetrics(db, schedule.id, concurrentClient),
    ]);
    assert.ok(["SYNCED", "FRESH"].includes(workflow.status));
    assert.equal(await db.facebookMetricSnapshot.count({ where: { scheduleId: schedule.id } }), 1);
    assert.deepEqual(manual.metrics, metrics);

    const justBeforeManual = new Date(Date.now() - 1000);
    await db.facebookMetricSnapshot.update({ where: { id: manual.id }, data: { capturedAt: justBeforeManual } });
    assert.notEqual((await collectFacebookMetrics(db, schedule.id, client)).id, manual.id);
    assert.deepEqual((await collectFacebookMetrics(db, imported.id, client)).metrics, metrics);
  } finally {
    await db.post.deleteMany({ where: { id: { in: posts } } });
  }
});

test("G3 DB: report isolation, replay, metrics dedupe and evidence-only reconciliation", { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
  const pageId = "99812345001";
  const otherPage = "99812345002";
  const now = new Date("2026-11-02T12:00Z");
  const input = { from: "2026-11-01T00:00:00+07:00", to: "2026-11-02T00:00:00+07:00", channel: "ALL" };
  const inbounds = [], posts = [], artifacts = [];
  try {
    for (const [page, reason, channel] of [[pageId, "MISSING_APPROVED_SOURCES", "COMMENT"], [pageId, "KEYWORD_CONFLICT", "MESSENGER"], [otherPage, "AI_NOT_PASSED", "COMMENT"]]) {
      const inbound = await db.adviceInbound.create({ data: { pageId: page, channel, mode: "SEMI_AUTO", remoteId: randomUUID(),
        incomingAt: new Date("2026-11-01T02:00Z"), text: "PRIVATE PERSON email@example.com", configVersion: 1 } });
      inbounds.push(inbound.id);
      await db.replyDecision.create({ data: { adviceKey: inbound.id, pageId: page, channel, mode: "SEMI_AUTO", inboundText: inbound.text, reason, decision: "NEEDS_HUMAN" } });
    }
    const capture = await captureKnowledgeGaps(db, pageId, input, now);
    assert.equal(capture.rows.length, 2);
    assert.ok(!JSON.stringify(capture).includes("PRIVATE"));
    assert.equal((await captureKnowledgeGaps(db, pageId, { ...input, channel: "COMMENT" }, now)).rows.length, 1);
    const { artifact, job } = await db.$transaction(tx => createArtifact(tx, "knowledge-gaps", capture));
    artifacts.push(artifact.id);
    await db.workflowJob.update({ where: { id: job.id }, data: { status: "RUNNING" } });
    const result = summarizeKnowledgeGaps(capture);
    await assert.rejects(saveKnowledgeGapReport(db, { jobId: job.id, entityId: artifact.id, result: { ...result, total: 999 } }), error => error.status === 400);
    assert.equal(await saveKnowledgeGapReport(db, { jobId: job.id, entityId: artifact.id, result }), true);
    assert.equal(await saveKnowledgeGapReport(db, { jobId: job.id, entityId: artifact.id, result }), false);
    const post = await db.post.create({ data: { topic: "G3 test", headline: "G3", content: "Verified", bannerUrl: "/media/test.png", approvedBy: "qa", platform: "Facebook", status: "PUBLISHING" } });
    posts.push(post.id);
    const schedule = await db.postSchedule.create({ data: { postId: post.id, pageId, target: "FACEBOOK", status: "UNCERTAIN", scheduledAt: now, attemptedAt: now, contentHash: publicationHash(post) } });
    let remote = { posts: [], complete: true };
    const clientFactory = () => ({ pageId, identity: async () => ({ pageId }), publishedPosts: async () => remote,
      verifyPost: async id => ({ externalPostId: id, permalink: `https://www.facebook.com/${id}` }),
      metrics: async () => ({ reactions: 1, comments: 0, shares: null, views: null, reach: null, impressions: null, insightsError: null }) });
    const item = { id: schedule.id, type: "POST" };
    assert.equal((await inspectUncertainSend(db, pageId, item, clientFactory)).status, "NEEDS_HUMAN");
    assert.equal((await db.postSchedule.findUnique({ where: { id: schedule.id } })).status, "UNCERTAIN");
    const publication = { id: `${pageId}_777`, from: { id: pageId }, message: "G3\n\nVerified", created_time: now.toISOString() };
    remote = { posts: [publication, { ...publication, id: `${pageId}_888` }], complete: true };
    assert.equal((await inspectUncertainSend(db, pageId, item, clientFactory)).status, "NEEDS_HUMAN");
    remote = { posts: [publication], complete: false };
    assert.equal((await inspectUncertainSend(db, pageId, item, clientFactory)).status, "NEEDS_HUMAN");
    remote.complete = true;
    assert.equal((await inspectUncertainSend(db, otherPage, item, clientFactory)).status, "IGNORED");
    assert.equal((await confirmUncertainSend(db, pageId, { ...item, externalId: `${pageId}_999` }, clientFactory)).status, "MATCHED");
    assert.equal((await confirmUncertainSend(db, pageId, { ...item, externalId: publication.id }, clientFactory)).status, "CONFIRMED");
    assert.equal((await confirmUncertainSend(db, pageId, { ...item, externalId: publication.id }, clientFactory)).status, "IGNORED");
    assert.ok((await metricSyncCandidates(db, pageId, now)).some(row => row.id === schedule.id));
    const synced = await Promise.all([1, 2].map(() => syncFacebookMetrics(db, schedule.id, pageId, { clientFactory, now })));
    assert.deepEqual(synced.map(row => row.status).sort(), ["FRESH", "SYNCED"]);
    const snapshots = await db.facebookMetricSnapshot.findMany({ where: { scheduleId: schedule.id } });
    assert.equal(snapshots.length, 1);
    assert.ok(!(await metricSyncCandidates(db, pageId, now)).some(row => row.id === schedule.id));
    assert.equal(snapshots[0].metrics.shares, null);
    const fail = () => ({ pageId, identity: async () => { throw new FacebookError("Quota", false, { graphCode: 613 }); } });
    assert.equal((await syncFacebookMetrics(db, schedule.id, pageId, { clientFactory: fail, now })).status, "QUOTA");
    const comment = await db.comment.create({ data: { postId: post.id, author: "Fixture", text: "Question", source: "FACEBOOK", pageId, externalId: "200_300", sourceHash: "fixture-hash" } });
    await db.adviceInbound.update({ where: { id: inbounds[0] }, data: { commentId: comment.id, remoteId: "200_300" } });
    const decision = await db.replyDecision.findUnique({ where: { adviceKey: inbounds[0] } });
    await db.replyDecision.update({ where: { id: decision.id }, data: { sendStatus: "UNCERTAIN", replyText: "Reply text", attemptedAt: now } });
    const reservation = await db.facebookReply.create({ data: { pageId, commentId: comment.id, sourceHash: "fixture-hash", text: "Reply text", status: "UNCERTAIN", attemptedAt: now } });
    const candidates = await reconciliationCandidates(db, pageId, now);
    assert.ok(candidates.some(item => item.type === "ADVICE" && item.id === decision.id));
    assert.ok(!candidates.some(item => item.type === "REPLY" && item.id === reservation.id));
    const replyFactory = () => ({ pageId, identity: async () => ({ pageId }), replies: async parent => {
      assert.equal(parent, "200_300");
      return { complete: true, comments: [{ id: "200_400", message: "Reply text", from: { id: pageId }, parent: { id: parent }, created_time: now.toISOString() }] };
    } });
    assert.equal((await confirmUncertainSend(db, pageId, { type: "ADVICE", id: decision.id, externalId: "200_400" }, replyFactory)).status, "CONFIRMED");
    assert.equal((await db.replyDecision.findUnique({ where: { id: decision.id } })).sendStatus, "SENT");
    assert.equal((await db.facebookReply.findUnique({ where: { id: reservation.id } })).status, "SENT");
  } finally {
    await db.workflowJob.deleteMany({ where: { entityId: { in: artifacts } } });
    await db.workflowArtifact.deleteMany({ where: { id: { in: artifacts } } });
    await db.replyDecision.deleteMany({ where: { adviceKey: { in: inbounds } } });
    await db.adviceInbound.deleteMany({ where: { id: { in: inbounds } } });
    await db.postSchedule.deleteMany({ where: { postId: { in: posts } } });
    await db.post.deleteMany({ where: { id: { in: posts } } });
    await db.$disconnect();
  }
});

test("G3 API: role checks, authenticated callback, failed report retry and CSV", { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
  const { app } = await import("../src/app.js");
  const { once } = await import("node:events");
  const { createServer } = await import("node:http");
  const { tokenHash, hashPassword } = await import("../src/lib/security.js");
  const pageId = "99812345009";
  const secret = randomUUID();
  const environment = { FACEBOOK_PAGE_ID: pageId, FACEBOOK_PAGE_ACCESS_TOKEN: "synthetic-only", FACEBOOK_GRAPH_API_VERSION: "v26.0", N8N_CALLBACK_SECRET: secret, N8N_BASE_URL: "" };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  const users = [], reports = [];
  let backend, n8n, corrupt = true;
  try {
    backend = app.listen(0, "127.0.0.1");
    await once(backend, "listening");
    const base = `http://127.0.0.1:${backend.address().port}`;
    n8n = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      const checked = runNode("bao-05-knowledge-gaps.json", "02 Validate aggregate snapshot", { body })[0].json;
      const payload = runNode("bao-05-knowledge-gaps.json", "03 Group rule outcomes and propose draft FAQs", checked)[0].json;
      if (corrupt) payload.result.total = 100;
      await fetch(base + "/api/workflow-internal/knowledge-gap-reports/callback", { method: "POST", headers: { "content-type": "application/json", "x-comm-token": secret }, body: JSON.stringify(payload) });
      res.writeHead(200); res.end("{}");
    });
    n8n.listen(0, "127.0.0.1"); await once(n8n, "listening");
    process.env.N8N_BASE_URL = `http://127.0.0.1:${n8n.address().port}`;
    const cookies = {};
    for (const role of ["ADMIN", "EDITOR", "REVIEWER"]) {
      const token = randomUUID();
      const user = await db.user.create({ data: { email: `${token}@test.invalid`, name: role, role, passwordHash: await hashPassword("fixture-only") } });
      users.push(user.id);
      await db.session.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 120000) } });
      cookies[role] = `comm_session=${token}`;
    }
    const request = (path, role = "EDITOR", method = "GET", body) => fetch(base + "/api" + path, {
      method, headers: { "content-type": "application/json", ...(cookies[role] ? { cookie: cookies[role] } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const period = { from: "2026-11-01T00:00:00+07:00", to: "2026-11-02T00:00:00+07:00", channel: "COMMENT" };
    assert.equal((await request("/knowledge-gap-reports", "NONE", "POST", period)).status, 401);
    assert.equal((await request("/knowledge-gap-reports", "REVIEWER", "POST", period)).status, 403);
    assert.equal((await request("/workflow-internal/reconciliation/candidates")).status, 401);
    assert.equal((await request("/reconciliation", "EDITOR")).status, 403);
    assert.equal((await request("/knowledge-gap-reports", "EDITOR", "POST", { ...period, from: "2026-02-30T00:00Z" })).status, 400);
    const created = await request("/knowledge-gap-reports", "EDITOR", "POST", period);
    assert.equal(created.status, 201);
    const id = (await created.json()).data.id;
    reports.push(id);
    const waitFor = async status => {
      for (let i = 0; i < 100; i++) {
        const row = await db.workflowArtifact.findUnique({ where: { id } });
        if (row.status === status) return row;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail(`Report did not reach ${status}`);
    };
    await waitFor("FAILED");
    corrupt = false;
    assert.equal((await request(`/specialty-reports/${id}/retry`, "REVIEWER", "POST", {})).status, 403);
    assert.equal((await request(`/specialty-reports/${id}/retry`, "EDITOR", "POST", {})).status, 200);
    await waitFor("COMPLETED");
    const listed = await request("/specialty-reports?kind=knowledge-gaps", "REVIEWER");
    assert.ok((await listed.json()).data.some(row => row.id === id));
    const csv = await request(`/specialty-reports/${id}/csv`, "REVIEWER");
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.match(await csv.text(), /Asia\/Ho_Chi_Minh/);
    assert.equal((await request(`/specialty-reports/${id}/retry`, "EDITOR", "POST", {})).status, 409);
  } finally {
    if (backend) await new Promise(resolve => backend.close(resolve));
    if (n8n) await new Promise(resolve => n8n.close(resolve));
    await db.workflowJob.deleteMany({ where: { entityId: { in: reports } } });
    await db.workflowArtifact.deleteMany({ where: { id: { in: reports } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
    await db.$disconnect();
  }
});
