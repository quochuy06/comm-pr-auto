import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import path from "node:path";
import db from "../src/prisma.js";
import { createVideoJob, syncVideoJob, videoDir } from "../src/services/videoJobs.js";
import { mockProvider } from "../src/services/video/mock.js";
import { approveVideo } from "../src/services/videoApprovals.js";
import { tokenHash } from "../src/lib/security.js";
import { app } from "../src/app.js";
import {
  createVideoSchedule,
  cancelVideoSchedule,
  getSchedule,
  listVideoSchedules,
} from "../src/services/videoSchedules.js";

const skip = process.env.RUN_DB_TESTS !== "true";
const pageId = "99812345678";

test("VideoSchedule: đặt lịch cho asset hoàn tất, chặn trùng/quá khứ/chưa xong, hủy idempotent", { skip }, async () => {
  const jobIds = [];
  const files = [];
  try {
    // Tạo video thật qua mock provider
    const job = await createVideoJob(db, { prompt: "lịch test", duration: 3, aspectRatio: "9:16" }, { provider: mockProvider, entityId: randomUUID() });
    jobIds.push(job.jobId);
    const done = await syncVideoJob(db, job.jobId, { provider: mockProvider });
    assert.equal(done.status, "SUCCEEDED");
    files.push(path.basename(done.result.url));

    // Video job đang sinh (PENDING) → 409
    const pendingJob = await createVideoJob(db, { prompt: "đang sinh", duration: 3 }, {
      provider: { ...mockProvider, async getJob() { return { status: "RUNNING" }; } },
      entityId: randomUUID(),
    });
    jobIds.push(pendingJob.jobId);

    await assert.rejects(
      createVideoSchedule(db, { pageId, videoJobId: "khong-ton-tai", scheduledAt: new Date(Date.now() + 3600e3) }),
      (e) => e.status === 404,
    );
    await assert.rejects(
      createVideoSchedule(db, { pageId, videoJobId: pendingJob.jobId, scheduledAt: new Date(Date.now() + 3600e3) }),
      (e) => e.status === 409,
    );
    await assert.rejects(
      createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: new Date(Date.now() - 1000) }),
      (e) => e.status === 400,
    );
    await assert.rejects(
      createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: new Date(Date.now() + 3600e3), target: "TIKTOK" }),
      (e) => e.status === 400,
    );

    const when = new Date(Date.now() + 2 * 3600e3);
    await assert.rejects(createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: when }), (e) => e.status === 409);
    await approveVideo(db, done.jobId, { expectedSha256: done.result.sha256, reviewedBy: "video-schedule-test" });
    const schedule = await createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: when, expectedSha256: done.result.sha256, createdBy: "huy" });
    assert.equal(schedule.status, "PENDING");
    assert.equal(schedule.target, "FACEBOOK_PAGE");
    assert.equal(schedule.video.status, "SUCCEEDED");
    assert.equal(schedule.approvalCurrent, true);

    // Trùng lịch → 409
    await assert.rejects(
      createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: when, expectedSha256: done.result.sha256 }),
      (e) => e.status === 409,
    );

    // Hủy idempotent
    const cancelled = await cancelVideoSchedule(db, schedule.id, { by: "huy" });
    assert.equal(cancelled.status, "CANCELLED");
    assert.equal((await cancelVideoSchedule(db, schedule.id)).status, "CANCELLED");

    // Đã hủy → đặt lịch mới được (slot đã nhả)
    const rescheduled = await createVideoSchedule(db, { pageId, videoJobId: done.jobId, scheduledAt: when, expectedSha256: done.result.sha256, createdBy: "huy" });
    assert.equal(rescheduled.status, "PENDING");

    const all = await listVideoSchedules(db, { status: "PENDING" });
    assert.ok(all.some((s) => s.id === rescheduled.id));
    assert.equal((await getSchedule(db, rescheduled.id)).videoJobId, done.jobId);
  } finally {
    const schedules = await db.videoSchedule.findMany({ where: { videoJobId: { in: jobIds } } });
    await db.auditLog.deleteMany({ where: { entityId: { in: [...jobIds, ...schedules.map(({ id }) => id)] } } });
    await db.videoSchedule.deleteMany({ where: { videoJobId: { in: jobIds } } });
    await db.workflowJob.deleteMany({ where: { id: { in: jobIds } } });
    for (const f of files) await rm(path.join(videoDir, f), { force: true });
    await db.$disconnect();
  }
});

test("Video approval API allows one recorded review per version and fences stale schedules", { skip }, async () => {
  const jobId = randomUUID();
  const sha = "a".repeat(64);
  const changedSha = "b".repeat(64);
  const userIds = [];
  let server;
  const keys = ["FACEBOOK_PAGE_ID", "FACEBOOK_PAGE_ACCESS_TOKEN", "FACEBOOK_GRAPH_API_VERSION"];
  const previous = keys.map((key) => process.env[key]);
  [process.env.FACEBOOK_PAGE_ID, process.env.FACEBOOK_PAGE_ACCESS_TOKEN, process.env.FACEBOOK_GRAPH_API_VERSION] =
    [pageId, "test-only-page-token", "v26.0"];
  try {
    await db.workflowJob.create({ data: {
      id: jobId, kind: "video.generate", entityId: jobId, status: "SUCCEEDED",
      videoAsset: { create: { provider: "mock", prompt: "Phiên bản video QA", status: "SUCCEEDED", sha256: sha, filePath: "/media/videos/fixture.mp4" } },
    } });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const api = `http://127.0.0.1:${server.address().port}/api/video`;
    const call = (token, path, body) => fetch(api + path, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: `comm_session=${token}` },
      body: JSON.stringify(body),
    });
    async function account(role) {
      const token = randomUUID();
      const { id } = await db.user.create({
        data: {
          email: `${token}@qa.invalid`, name: "QA video", role, passwordHash: "unused",
          sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 60000) } },
        },
      });
      userIds.push(id);
      return token;
    }
    const [editor, reviewer, secondReviewer] = await Promise.all([account("EDITOR"), account("REVIEWER"), account("REVIEWER")]);
    const route = `/jobs/${jobId}/approve`;
    assert.equal((await call(editor, route, { expectedSha256: sha })).status, 403);
    assert.equal((await call(reviewer, route, {})).status, 400);
    const concurrent = await Promise.all([reviewer, secondReviewer].map((token) => call(token, route, { expectedSha256: sha })));
    assert.deepEqual(concurrent.map((r) => r.status), [200, 200]);
    const states = await Promise.all(concurrent.map(async (r) => (await r.json()).data));
    assert.deepEqual(states[0].approval, states[1].approval);
    assert.equal(states[0].approval.sha256, sha);
    assert.equal(await db.auditLog.count({ where: { entityId: jobId, action: "video_asset.approve" } }), 1);
    const options = { videoJobId: jobId, scheduledAt: new Date(Date.now() + 3600e3), expectedSha256: sha };
    assert.equal((await call(editor, "/schedules", options)).status, 400);
    assert.equal((await call(reviewer, "/schedules", { ...options, confirmFacebook: true })).status, 403);
    options.confirmFacebook = true;
    options.caption = "Caption QA";
    const created = await call(editor, "/schedules", options);
    assert.equal(created.status, 201);
    const schedule = (await created.json()).data;
    assert.equal(schedule.pageId, pageId);
    assert.equal(schedule.caption, options.caption);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/workflow-internal/video-publishing/candidates`)).status, 401);
    await db.videoAsset.update({ where: { jobId }, data: { sha256: changedSha } });
    assert.equal((await getSchedule(db, schedule.id)).approvalCurrent, false);
    assert.equal((await call(reviewer, route, { expectedSha256: sha })).status, 409);
    assert.equal((await call(reviewer, route, { expectedSha256: changedSha })).status, 200);
    assert.equal((await getSchedule(db, schedule.id)).approvalCurrent, false);
    await cancelVideoSchedule(db, schedule.id);
    assert.equal((await call(editor, "/schedules", options)).status, 409);
    const replacement = await call(editor, "/schedules", { ...options, expectedSha256: changedSha });
    assert.equal(replacement.status, 201);
    assert.equal((await replacement.json()).data.approvalCurrent, true);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
    const schedules = await db.videoSchedule.findMany({ where: { videoJobId: jobId } });
    await db.auditLog.deleteMany({ where: { entityId: { in: [jobId, ...schedules.map(({ id }) => id)] } } });
    await db.workflowJob.deleteMany({ where: { id: jobId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});

test("A late provider poll cannot replace a completed and reviewed video", { skip }, async () => {
  const job = await createVideoJob(db, { prompt: "Đồng bộ video đồng thời", duration: 3 }, { provider: mockProvider });
  const files = new Set();
  let resume;
  let reached;
  const held = new Promise((resolve) => { resume = resolve; });
  const entered = new Promise((resolve) => { reached = resolve; });
  const delayed = syncVideoJob(db, job.jobId, {
    provider: {
      ...mockProvider,
      async fetchVideo(...args) {
        reached();
        await held;
        return mockProvider.fetchVideo(...args);
      },
    },
  });
  try {
    await Promise.race([entered, delayed]);
    const winner = await syncVideoJob(db, job.jobId, { provider: mockProvider });
    files.add(path.basename(winner.result.url));
    const approval = await approveVideo(db, job.jobId, {
      expectedSha256: winner.result.sha256, reviewedBy: "qa-video-race",
    });
    resume();
    const late = await delayed;
    if (late.result) files.add(path.basename(late.result.url));
    assert.equal(late.result.url, winner.result.url);
    assert.deepEqual(late.approval, approval);
  } finally {
    resume();
    await delayed.catch(() => undefined);
    await db.auditLog.deleteMany({ where: { entityId: job.jobId } });
    await db.workflowJob.deleteMany({ where: { id: job.jobId } });
    for (const file of files) await rm(path.join(videoDir, file), { force: true });
    await db.$disconnect();
  }
});
