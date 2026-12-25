import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import db from "../src/prisma.js";
import { createFacebookVideoClient } from "../src/services/video/facebook.js";
import { FacebookError } from "../src/services/facebook.js";
import { videoDir } from "../src/services/videoJobs.js";
import { cancelVideoSchedule, createVideoSchedule } from "../src/services/videoSchedules.js";
import {
  publishScheduledVideo, uploadScheduledVideo, verifyScheduledVideo, videoPublishCandidates,
} from "../src/services/videoPublishing.js";

const videoId = "100123456789001";
const pageId = "998123456700";
const hash = "a".repeat(64);
const fakeBytes = Buffer.alloc(64);
const skip = process.env.RUN_DB_TESTS !== "true";

test("Facebook Reel transport sends only scoped Meta calls and resumes the raw MP4 at the reported offset", async () => {
  const seen = [];
  const client = createFacebookVideoClient({ pageId, version: "v26.0", token: "fake-token" }, async (url, options) => {
    seen.push({ url, ...options });
    if (seen.length === 1) return Response.json({ id: pageId, name: "Test Page" });
    if (seen.length === 2) return Response.json({ video_id: videoId, upload_url: `https://rupload.facebook.com/video-upload/v27.0/${videoId}` });
    if (seen.length === 3) return Response.json({ success: true });
    if (seen.length === 4) return Response.json({ success: true, post_id: "100234" });
    if (seen.length === 5) return Response.json({ id: videoId, status: { publishing_phase: { publish_status: "published" } } });
    return Response.json({ data: [{ id: videoId }] });
  });
  await client.identity();
  assert.equal(await client.start(), videoId);
  await client.upload(videoId, fakeBytes, 12);
  assert.equal(await client.publish(videoId, "Caption"), `${pageId}_100234`);
  assert.equal((await client.status(videoId)).publishing_phase.publish_status, "published");
  assert.equal(await client.listedReel(videoId, new Date()), true);
  assert.equal(seen[2].url, `https://rupload.facebook.com/video-upload/${videoId}`);
  assert.equal(seen[2].headers.Authorization, "OAuth fake-token");
  assert.equal(seen[2].headers.file_size, "64");
  assert.equal(seen[2].headers.offset, "12");
  assert.equal(seen[2].body.length, 52);
  assert.equal(seen[3].body.get("video_state"), "PUBLISHED");
  assert.equal(seen[3].body.get("description"), "Caption");
  assert.equal(seen[3].body.get("is_ai_generated"), "true");
  assert.ok(seen.every(call => call.redirect === "error"));

  const wrongHost = createFacebookVideoClient({ pageId, version: "v26.0", token: "fake-token" }, async () =>
    Response.json({ video_id: videoId, upload_url: `https://rupload.facebook.com.example.invalid/video-upload/${videoId}` }));
  await assert.rejects(wrongHost.start(), FacebookError);
});

async function fixture() {
  const videoJobId = randomUUID();
  const fileName = `${videoJobId}.mp4`;
  const testFile = path.join(videoDir, fileName);
  const job = await db.workflowJob.create({
    data: {
      id: videoJobId, kind: "video.generate", entityId: videoJobId, status: "SUCCEEDED",
      videoAsset: { create: {
        provider: "mock", prompt: "QA", status: "SUCCEEDED", sha256: hash, filePath: `/media/videos/${fileName}`,
        width: 720, height: 1280, approvedSha256: hash, approvedBy: "qa", approvedAt: new Date(),
      } },
    },
  });
  const base = Date.now();
  const scheduledAt = new Date(base + 65_000);
  try {
    const schedule = await createVideoSchedule(db, {
      videoJobId: job.id, pageId, expectedSha256: hash, caption: "Đã xác nhận", scheduledAt,
    });
    return {
      schedule, scheduledAt, base, jobId: job.id, testFile,
      read: () => db.videoSchedule.findUniqueOrThrow({ where: { id: schedule.id } }),
      async cleanup() {
        await db.auditLog.deleteMany({ where: { entityId: schedule.id } });
        await db.workflowJob.delete({ where: { id: job.id } });
        await rm(testFile, { force: true });
      },
    };
  } catch (error) {
    await db.workflowJob.delete({ where: { id: job.id } });
    throw error;
  }
}

test("Approved Reel stages before its schedule, sends once at its due time, and recovers a lost reply using Meta reads", { skip }, async () => {
  const f = await fixture();
  const { id } = f.schedule;
  let uploads = 0, starts = 0, finishes = 0, published = false;
  const client = {
    pageId, identity: async () => {},
    start: async () => { starts++; return videoId; },
    upload: async () => { uploads++; },
    publish: async (_id, caption) => {
      finishes++;
      assert.equal(caption, "Đã xác nhận");
      throw new FacebookError("Network response was lost.", true);
    },
    status: async () => published
      ? { video_status: "ready", publishing_phase: { publish_status: "published", publish_time: Math.floor(+f.scheduledAt/1000) } }
      : { video_status: "processing", publishing_phase: { status: "in_progress" } },
  };
  const work = { clientFactory: () => client, readVideo: async () => fakeBytes };
  const now = new Date(f.base);
  try {
    const legacy = await db.videoSchedule.create({ data: {
      videoJobId: f.jobId, status: "CANCELLED", scheduledAt: now,
    } });
    assert.deepEqual((await videoPublishCandidates(db, now)).filter(row => [id, legacy.id].includes(row.id)), [{ id, action: "UPLOAD" }]);
    await Promise.all([uploadScheduledVideo(db, id, { ...work, now }), uploadScheduledVideo(db, id, { ...work, now })]);
    assert.equal(starts, 1);
    assert.equal(uploads, 1);
    assert.equal((await f.read()).status, "UPLOADED");
    assert.equal((await publishScheduledVideo(db, id, { ...work, now })).status, "IGNORED");
    assert.equal(finishes, 0);
    const due = { ...work, now: f.scheduledAt };
    await Promise.all([publishScheduledVideo(db, id, due), publishScheduledVideo(db, id, due)]);
    assert.equal(finishes, 1);
    assert.equal((await f.read()).status, "UNCERTAIN");
    await assert.rejects(cancelVideoSchedule(db, id), error => error.status === 409);

    const over = { ...work, now: new Date(+f.scheduledAt + 16 * 60_000) };
    assert.equal((await verifyScheduledVideo(db, id, over)).status, "UNCERTAIN");
    assert.equal((await f.read()).nextCheckAt, null);
    published = true;
    assert.equal((await verifyScheduledVideo(db, id, { ...over, reviewedBy: "QA" })).status, "PUBLISHED");
    assert.equal((await f.read()).permalink, `https://www.facebook.com/reel/${videoId}`);
    assert.equal((await f.read()).publishedAt.toISOString(), new Date(Math.floor(+f.scheduledAt/1000)*1000).toISOString());
    assert.equal((await publishScheduledVideo(db, id, over)).status, "IGNORED");
    assert.equal(finishes, 1);
    assert.equal(await db.auditLog.count({ where: { entityId: id, action: "video_schedule.publish_started" } }), 1);
  } finally { await f.cleanup(); }
});

test("Published Reel uses Meta's timestamp with UTC offset, never the verification time", { skip }, async t => {
  const f = await fixture();
  t.after(f.cleanup);
  const { id } = f.schedule;
  const now = new Date(+f.scheduledAt + 90_000);
  await db.videoSchedule.update({ where: { id }, data: {
    status: "PUBLISHING", externalVideoId: videoId, publishAttemptedAt: f.scheduledAt, nextCheckAt: now,
  } });
  const timestamp = new Date(+f.scheduledAt + 4000);
  const publish_time = timestamp.toISOString().replace(/Z$/, "+0000");
  const clientFactory = () => ({
    pageId, identity: async () => {},
    status: async () => ({ publishing_phase: { publish_status: "published", publish_time } }),
  });
  assert.equal((await verifyScheduledVideo(db, id, { now, clientFactory })).status, "PUBLISHED");
  const saved = await f.read();
  assert.deepEqual(saved.publishedAt, timestamp);
  assert.deepEqual(saved.verifiedAt, now);
});

test("Interrupted upload retains its Meta ID, and replacing the reviewed hash blocks the final publish", { skip }, async () => {
  const f = await fixture();
  const { id } = f.schedule;
  let opens = 0;
  const offsets = [];
  const client = {
    pageId, identity: async () => {}, start: async () => { opens++; return videoId; },
    status: async () => ({ uploading_phase: { status: "in_progress", bytes_transfered: 12 } }),
    upload: async (_id, _bytes, offset) => {
      offsets.push(offset);
      if (offset === 0) throw new FacebookError("Transfer interrupted.", true);
    },
    publish: async () => assert.fail("Changed video reached Meta publish"),
  };
  const work = { clientFactory: () => client, readVideo: async () => fakeBytes };
  try {
    await uploadScheduledVideo(db, id, { ...work, now: new Date(f.base) });
    assert.equal((await f.read()).status, "UPLOADING");
    assert.equal((await f.read()).externalVideoId, videoId);
    assert.equal((await uploadScheduledVideo(db, id, { ...work, now: new Date(f.base + 20_000) })).status, "UPLOADED");
    assert.equal(opens, 1);
    assert.deepEqual(offsets, [0, 12]);
    await db.videoAsset.update({ where: { jobId: f.jobId }, data: { sha256: "b".repeat(64) } });
    assert.equal((await publishScheduledVideo(db, id, { ...work, now: f.scheduledAt })).status, "FAILED");
    assert.equal((await f.read()).publishAttemptedAt, null);
    assert.equal((await cancelVideoSchedule(db, id)).status, "CANCELLED");
  } finally { await f.cleanup(); }
});

test("An old schedule without confirmed Page and a mismatched MP4 never reach Meta", { skip }, async () => {
  const f = await fixture();
  const { id } = f.schedule;
  const work = { clientFactory: () => assert.fail("Unconfirmed or changed video reached Meta"), now: f.scheduledAt };
  try {
    await db.videoSchedule.update({ where: { id }, data: { pageId: null } });
    assert.equal((await videoPublishCandidates(db, f.scheduledAt)).some(row => row.id === id), false);
    assert.equal((await uploadScheduledVideo(db, id, work)).status, "IGNORED");
    await db.videoSchedule.update({ where: { id }, data: { pageId } });
    await mkdir(videoDir, { recursive: true });
    await writeFile(f.testFile, fakeBytes, { flag: "wx" });
    assert.equal((await uploadScheduledVideo(db, id, work)).status, "FAILED");
    assert.match((await f.read()).error, /đã thay đổi/);
  } finally { await f.cleanup(); await db.$disconnect(); }
});
