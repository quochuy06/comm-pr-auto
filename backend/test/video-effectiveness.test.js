import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { createArtifact } from "../src/services/expansion.js";
import { captureVideoReport, saveVideoReport, videoReportKind } from "../src/services/videoReports.js";
import { specialtyReportCsv } from "../src/services/reportCsv.js";

const workflow = JSON.parse(readFileSync(new URL("../../n8n/workflows/bao-06-video-effectiveness.json", import.meta.url)));
const period = { from: "2026-11-02T00:00:00+07:00", to: "2026-11-03T00:00:00+07:00" };
const start = new Date(period.from);
const now = new Date(period.to);
const pageId = "999005551";
function execute(context, jobId = "job", entityId = "report") {
  let json = { body: { jobId, entityId, context } };
  for (const node of workflow.nodes.slice(1, -1)) {
    json = new Function("$input", node.parameters.jsCode)({ first: () => ({ json }) })[0].json;
  }
  return json;
}

test("BAO-WF06 validates webhook rows, handles empty periods and preserves missing vs zero", async () => {
  assert.equal(workflow.nodes[0].parameters.path, "video-effectiveness-report");
  assert.equal(workflow.nodes[0].parameters.responseMode, "lastNode");
  assert.match(workflow.nodes.at(-1).parameters.url, /workflow-internal\/video-effectiveness-reports\/callback$/);
  const empty = { pageId, period, capturedAt: period.to, jobs: [], schedules: [] };
  const { result } = execute(empty);
  assert.equal(result.generation.averageSeconds, null);
  assert.equal(result.generation.confirmedUsd, null);
  assert.equal(result.publication.metrics.views.value, null);
  const job = { status: "SUCCEEDED", error: null, elapsedMs: 0, usdMicros: 0 };
  const zero = execute({ ...empty, jobs: [job] }).result;
  assert.equal(zero.generation.confirmedUsd, 0);
  assert.equal(zero.generation.averageSeconds, 0);
  assert.throws(() => execute({ ...empty, jobs: [{ ...job, usdMicros: -1 }] }));
  assert.throws(() => execute({ ...empty, jobs: Array(501).fill(job) }));
  assert.throws(() => execute({ ...empty, schedules: [{ status: "FAILED", imported: true, snapshot: {} }] }));
  for (const invalid of [{ from: period.to }, { from: "2026-11-02" }, { to: "2027-12-01T10:00Z" }])
    await assert.rejects(captureVideoReport(null, pageId, { ...period, ...invalid }, now), e => e.status === 400);
});

test("BAO-WF06 DB: scope, verified imports, latest in-period metrics, receipt binding and callback replay", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  const ids = [], users = [];
  let postId, reportId, server;
  const old = { ...process.env };
  try {
    Object.assign(process.env, { FACEBOOK_PAGE_ID: pageId, FACEBOOK_GRAPH_API_VERSION: "v26.0",
      FACEBOOK_PAGE_ACCESS_TOKEN: "fixture", N8N_CALLBACK_SECRET: randomUUID() });
    async function job(status, { kind = "video.generate", page = pageId, createdAt = start, provider = "fal" } = {}) {
      const id = randomUUID();
      await db.workflowJob.create({ data: { id, kind, entityId: id, createdAt, status,
        updatedAt: new Date(+createdAt + 3500), error: status === "FAILED" ? "PROVIDER_TIMEOUT" : null,
        contractSnapshot: { pageId: page, params: { prompt: "PRIVATE" } },
        videoAsset: { create: { provider, status, prompt: "PRIVATE" } } } });
      ids.push(id);
      return id;
    }
    const ok = await job("SUCCEEDED");
    const imported = () => job("SUCCEEDED", { kind: "video.import", page: null });
    const failed = await job("FAILED");
    await job("PENDING");
    await job("SUCCEEDED", { provider: "mock" });
    await job("SUCCEEDED", { page: "888" });
    await job("SUCCEEDED", { createdAt: now });
    for (const jobId of [ok, failed]) {
      const id = randomUUID();
      await db.workflowAttempt.create({ data: { id, jobId, leaseOwner: "fixture", leaseUntil: now,
        providerJobId: "PRIVATE", receipt: { jobId, attemptId: id,
          billing: { providerJobId: jobId === ok ? "PRIVATE" : "wrong", currency: "USD", receiptId: "PRIVATE",
            status: "CONFIRMED", amountMicros: 230000 } } } });
    }
    const externalPostId = pageId + "_1234";
    const schedule = { scheduledAt: start, target: "FACEBOOK_PAGE", pageId,
      status: "PUBLISHED", externalPostId, verifiedAt: start, publishAttemptedAt: start };
    await db.videoSchedule.createMany({ data: [
      { ...schedule, videoJobId: await imported(), externalVideoId: "111" }, { ...schedule, videoJobId: await imported(), externalVideoId: "222" },
      { ...schedule, videoJobId: await imported(), verifiedAt: null }, { ...schedule, videoJobId: await imported(), status: "FAILED" },
      { ...schedule, videoJobId: await imported(), status: "UNCERTAIN", pageId: "888" }, { ...schedule, videoJobId: await imported(), scheduledAt: now },
    ] });
    const post = await db.post.create({ data: { topic: "Fixture", headline: "Report", content: "PRIVATE", status: "PUBLISHED" } });
    postId = post.id;
    await db.postSchedule.create({ data: { postId, pageId, target: "FACEBOOK", status: "PUBLISHED",
      externalPostId, scheduledAt: start, contentHash: "fixture", metricSnapshots: { create: [
        { capturedAt: start, metrics: { views: 10 } },
        { capturedAt: new Date(+start + 1000), metrics: { views: 15, comments: 0, shares: null, note: "PRIVATE" } },
        { capturedAt: now, metrics: { views: 999 } },
      ] } } });
    const input = await captureVideoReport(db, pageId, period, now);
    assert.doesNotMatch(JSON.stringify(input), /PRIVATE|999005551_1234/);
    const { artifact, job: reportJob } = await db.$transaction(tx => createArtifact(tx, videoReportKind, input));
    ids.push(reportJob.id);
    reportId = artifact.id;
    await db.workflowJob.update({ where: { id: reportJob.id }, data: { status: "RUNNING" } });
    const callback = execute(input, reportJob.id, reportId);
    const { generation, publication } = callback.result;
    assert.deepEqual(generation, { total: 3, succeeded: 1, failed: 1, pending: 1, simulated: 1,
      errors: { PROVIDER_TIMEOUT: 1 }, averageSeconds: 3.5, samples: 1, confirmedUsd: 0.23, billed: 1 });
    assert.deepEqual(publication.counts, { PUBLISHED: 2, UNCERTAIN: 1, FAILED: 1, PENDING: 0, CANCELLED: 0 });
    assert.equal(publication.importedPublished, 2);
    assert.deepEqual(publication.metrics.views, { value: 15, samples: 1 });
    assert.deepEqual(publication.metrics.comments, { value: 0, samples: 1 });
    assert.deepEqual(publication.metrics.shares, { value: null, samples: 0 });
    assert.equal(await saveVideoReport(db, "888", callback), false);
    assert.equal(await saveVideoReport(db, pageId, { ...callback, jobId: "stale" }), false);
    await assert.rejects(saveVideoReport(db, pageId, { ...callback, result: {} }), e => e.status === 400);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const request = (path, options) => fetch("http://127.0.0.1:" + server.address().port + "/api" + path, options);
    const send = (secret) => request("/workflow-internal/video-effectiveness-reports/callback", {
      method: "POST", body: JSON.stringify(callback), headers: { "Content-Type": "application/json", "x-comm-token": secret },
    });
    assert.equal((await send("wrong")).status, 401);
    const replays = await Promise.all([1, 2].map(async () => (await send(process.env.N8N_CALLBACK_SECRET)).json()));
    assert.deepEqual(replays.map(r => r.ignored).sort(), [false, true]);
    const token = randomUUID();
    const user = await db.user.create({ data: { name: "Review", email: token + "@test.invalid", role: "REVIEWER",
      passwordHash: "unused", sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 60000) } } } });
    users.push(user.id);
    const headers = { cookie: "comm_session=" + token };
    assert.equal((await request("/video-effectiveness-reports", { method: "POST", headers })).status, 403);
    assert.equal((await request("/specialty-reports?kind=video-effectiveness&pageId=888", { headers })).status, 404);
    const list = await (await request("/specialty-reports?kind=video-effectiveness", { headers })).json();
    assert.equal(list.data.find(r => r.id === reportId).status, "COMPLETED");
    const csv = await (await request("/specialty-reports/" + reportId + "/csv", { headers })).text();
    assert.equal(csv, specialtyReportCsv({ kind: videoReportKind, result: callback.result }).replace(/^\uFEFF/, ""));
    assert.match(csv, /"shares","","0","2"/);
    assert.match(csv, /"views","15","1","2"/);
  } finally {
    server?.close();
    for (const key of ["FACEBOOK_PAGE_ID", "FACEBOOK_GRAPH_API_VERSION", "FACEBOOK_PAGE_ACCESS_TOKEN", "N8N_CALLBACK_SECRET"])
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    await db.user.deleteMany({ where: { id: { in: users } } });
    if (reportId) {
      await db.auditLog.deleteMany({ where: { entityId: reportId } });
      await db.workflowArtifact.deleteMany({ where: { id: reportId } });
    }
    if (postId) await db.post.deleteMany({ where: { id: postId } });
    await db.workflowJob.deleteMany({ where: { id: { in: ids } } });
  }
});
