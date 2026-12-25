import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { audit, HttpError } from "../lib/errors.js";
import { FacebookError } from "./facebook.js";
import { videoDir, verifyVideo } from "./videoJobs.js";
import { videoScheduleApprovalCurrent } from "./videoSchedules.js";
import { createFacebookVideoClient } from "./video/facebook.js";

const uploadLeadMs = 2 * 60_000;
const latestStartMs = 10 * 60_000;
const uploadLeaseMs = 2 * 60_000;
const publicationTimeoutMs = 15 * 60_000;
const maxVideoBytes = 50 * 1024 * 1024;
const retryMs = 15_000;
const checkDate = (now, offset) => new Date(+now + offset);
const scope = { target: "FACEBOOK_PAGE", pageId: { not: null } };
const waitingForProof = ["PUBLISHING", "UNCERTAIN"];
const result = (id, status) => ({ id, status });
const current = ({ id, status, updatedAt }) => ({ id, status, updatedAt });

// Meta returns publish_time as Unix seconds or a date with an explicit UTC offset.
function metaPublishTime(value) {
  let ms;
  if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)))
    ms = Number(value) * 1000;
  else if (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(value))
    ms = Date.parse(value);
  return ms > 0 && Number.isFinite(+new Date(ms)) ? new Date(ms) : null;
}

export async function videoPublishCandidates(db, now = new Date()) {
  const rows = await db.videoSchedule.findMany({
    where: {
      ...scope,
      OR: [
        { status: "PENDING", scheduledAt: { lte: checkDate(now, uploadLeadMs) } },
        { status: "UPLOADING", nextCheckAt: { lte: now } },
        { status: "UPLOADED", scheduledAt: { lte: now } },
        { status: { in: waitingForProof }, nextCheckAt: { lte: now } },
      ],
    },
    select: { id: true, status: true }, orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: 5,
  });
  return rows.map(({ id, status }) => ({
    id, action: status === "UPLOADED" ? "PUBLISH" : waitingForProof.includes(status) ? "VERIFY" : "UPLOAD",
  }));
}

async function loadReel(asset, expectedSha) {
  if (!/^\/media\/videos\/[a-z0-9-]+\.mp4$/i.test(asset.filePath || ""))
    throw new HttpError(409, "Video phải là tệp MP4 đã lưu trong Studio.");
  let file;
  try {
    file = await open(path.join(videoDir, path.basename(asset.filePath)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > maxVideoBytes)
      throw new HttpError(409, "Tệp MP4 không hợp lệ hoặc vượt quá 50 MB.");
    const bytes = await file.readFile();
    if (bytes.length > maxVideoBytes || createHash("sha256").update(bytes).digest("hex") !== expectedSha)
      throw new HttpError(409, "Tệp MP4 đã thay đổi sau khi duyệt.");
    try {
      const verified = await verifyVideo(bytes, { forFacebook: true });
      if (verified.verification !== "FFPROBE") throw new Error("Cần ffprobe để kiểm tra MP4 trước khi đăng.");
    } catch (error) {
      throw new HttpError(409, error.message);
    }
    return bytes;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(409, "Không đọc được tệp MP4 đã duyệt.");
  } finally {
    await file?.close();
  }
}

async function update(tx, row, data, action, actor = "SYSTEM") {
  let changed;
  try {
    changed = await tx.videoSchedule.update({ where: current(row), data });
  } catch (error) {
    if (error.code === "P2025") return null;
    throw error;
  }
  if (action) await audit(tx, actor, action, row.id, data.externalVideoId ?? row.externalVideoId);
  return changed;
}

const fail = (db, row, error) => db.$transaction(async tx =>
  result(row.id, (await update(tx, row, { status: "FAILED", error, nextCheckAt: null }, "video_schedule.failed"))?.status ?? "IGNORED"));

const messageOf = (error, fallback) => error instanceof FacebookError || error instanceof HttpError ? error.message : fallback;
const isLate = (row, now) => +now - +row.scheduledAt > latestStartMs;

async function samePage(clientFactory, pageId) {
  const client = clientFactory();
  if (client.pageId !== pageId) throw new HttpError(409, "Facebook Page đã đổi sau khi đặt lịch video.");
  await client.identity();
  return client;
}

function resumeOffset(status, byteLength) {
  const uploading = status.uploading_phase;
  const offset = Number(uploading?.bytes_transfered ?? uploading?.bytes_transferred ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > byteLength)
    throw new FacebookError("Meta trả vị trí tải video không hợp lệ.");
  if (["complete", "completed"].includes(uploading?.status) || status.video_status === "upload_complete") {
    if (offset !== 0 && offset !== byteLength)
      throw new FacebookError("Số byte Meta ghi nhận khác tệp MP4 đã duyệt.");
    return byteLength;
  }
  if (["error", "expired"].includes(status.video_status))
    throw new HttpError(409, "Phiên tải video Meta không còn sử dụng được.");
  if (!uploading?.status || !["not_started", "in_progress", "error"].includes(uploading.status))
    throw new FacebookError("Meta chưa trả tiến độ tải MP4.");
  return offset;
}

export async function uploadScheduledVideo(db, id, { now = new Date(), clientFactory = createFacebookVideoClient, readVideo = loadReel } = {}) {
  const schedule = await db.videoSchedule.findFirst({
    where: {
      id, ...scope,
      OR: [
        { status: "PENDING", scheduledAt: { lte: checkDate(now, uploadLeadMs) } },
        { status: "UPLOADING", nextCheckAt: { lte: now } },
      ],
    },
    include: { job: { include: { videoAsset: true } } },
  });
  if (!schedule) return result(id, "IGNORED");
  if (isLate(schedule, now)) return fail(db, schedule, "Đã quá giờ đăng video; hãy hủy và đặt lịch mới.");
  const asset = schedule.job.videoAsset;
  if (!videoScheduleApprovalCurrent(schedule, asset))
    return fail(db, schedule, "Bản video đã thay đổi hoặc phê duyệt không còn hiệu lực.");

  let claim = await update(db, schedule, { status: "UPLOADING", nextCheckAt: checkDate(now, uploadLeaseMs), error: null });
  if (!claim) return result(id, "IGNORED");
  try {
    const bytes = await readVideo(asset, schedule.approvedSha256);
    const client = await samePage(clientFactory, schedule.pageId);
    let offset = 0;
    if (claim.externalVideoId) {
      offset = resumeOffset(await client.status(claim.externalVideoId), bytes.length);
    } else {
      const externalVideoId = await client.start();
      claim = await update(db, claim, { externalVideoId });
      if (!claim) return result(id, "IGNORED");
    }
    if (offset < bytes.length) await client.upload(claim.externalVideoId, bytes, offset);
  } catch (error) {
    const message = messageOf(error, "Chưa chuẩn bị được video để đăng Facebook.");
    if (!(error instanceof FacebookError) || !(claim?.externalVideoId || error.uncertain))
      return fail(db, claim, message);
    return result(id, (await update(db, claim, { nextCheckAt: checkDate(now, retryMs), error: message }))?.status ?? "IGNORED");
  }
  const completed = await db.$transaction(tx => update(tx, claim, {
    status: "UPLOADED", nextCheckAt: null, error: null,
  }, "video_schedule.uploaded"));
  return result(id, completed?.status ?? "IGNORED");
}

export async function publishScheduledVideo(db, id, { now = new Date(), clientFactory = createFacebookVideoClient } = {}) {
  const schedule = await db.videoSchedule.findFirst({
    where: { id, ...scope, status: "UPLOADED", scheduledAt: { lte: now }, publishAttemptedAt: null, externalVideoId: { not: null } },
  });
  if (!schedule) return result(id, "IGNORED");
  if (isLate(schedule, now)) return fail(db, schedule, "Đã quá giờ đăng video; hãy hủy và đặt lịch mới.");
  let client;
  try {
    client = await samePage(clientFactory, schedule.pageId);
  } catch (error) {
    return fail(db, schedule, messageOf(error, "Chưa xác minh được Facebook Page để đăng video."));
  }

  const claim = await db.$transaction(async tx => {
    const { videoJobId } = schedule;
    await tx.$queryRaw`SELECT id FROM "VideoAsset" WHERE "jobId" = ${videoJobId} FOR SHARE`;
    const asset = await tx.videoAsset.findUnique({ where: { jobId: videoJobId } });
    if (!videoScheduleApprovalCurrent(schedule, asset))
      return update(tx, schedule, { status: "FAILED", error: "Phê duyệt không còn đúng bản MP4 đã tải.", nextCheckAt: null }, "video_schedule.failed");
    return update(tx, schedule, {
      status: "PUBLISHING", publishAttemptedAt: now, nextCheckAt: checkDate(now, 60_000),
    }, "video_schedule.publish_started");
  });
  if (claim?.status !== "PUBLISHING") return result(id, claim?.status ?? "IGNORED");

  let externalPostId;
  try {
    externalPostId = await client.publish(claim.externalVideoId, claim.caption);
  } catch (error) {
    const changed = await db.$transaction(tx => update(tx, claim, {
      status: "UNCERTAIN", nextCheckAt: now, error: messageOf(error, "Chưa rõ kết quả gửi lệnh đăng Facebook."),
    }, "video_schedule.uncertain"));
    return result(id, changed?.status ?? "IGNORED");
  }
  return result(id, (await update(db, claim, { externalPostId, nextCheckAt: now }))?.status ?? "IGNORED");
}

export async function verifyScheduledVideo(db, id, {
  now = new Date(), clientFactory = createFacebookVideoClient, reviewedBy,
} = {}) {
  const schedule = await db.videoSchedule.findFirst({
    where: {
      id, ...scope, status: { in: waitingForProof }, externalVideoId: { not: null }, publishAttemptedAt: { not: null },
      OR: [{ nextCheckAt: { lte: now } }, ...(reviewedBy ? [{ status: "UNCERTAIN", nextCheckAt: null }] : [])],
    },
  });
  if (!schedule) return result(id, "IGNORED");
  let failure, published = false, publishedAt = null;
  try {
    const client = await samePage(clientFactory, schedule.pageId);
    const status = await client.status(schedule.externalVideoId);
    const phase = status.publishing_phase;
    published = phase?.publish_status === "published";
    if (!published) {
      if ([status.video_status, status.processing_phase?.status, phase?.status, phase?.publish_status].includes("error"))
        return fail(db, schedule, "Meta xác nhận xử lý hoặc đăng video thất bại.");
      // Some API versions omit publish_status. The Page's published-reels edge
      // is a second source of proof once processing/publishing has finished.
      const complete = ["complete", "completed"];
      if (status.video_status === "ready" || complete.includes(phase?.status))
        published = await client.listedReel(schedule.externalVideoId, schedule.publishAttemptedAt);
    }
    if (published) publishedAt = metaPublishTime(phase?.publish_time);
  } catch (error) {
    failure = messageOf(error, "Chưa đọc được bằng chứng video trên Meta.");
  }
  if (published) {
    const changed = await db.$transaction(tx => update(tx, schedule, {
      status: "PUBLISHED", publishedAt, verifiedAt: now, nextCheckAt: null, error: null,
      permalink: `https://www.facebook.com/reel/${schedule.externalVideoId}`,
    }, "video_schedule.published", reviewedBy || "SYSTEM"));
    return result(id, changed?.status ?? "IGNORED");
  }
  const timedOut = +now - +schedule.publishAttemptedAt >= publicationTimeoutMs;
  const changed = await update(db, schedule, {
    status: timedOut ? "UNCERTAIN" : schedule.status,
    error: timedOut ? "Chưa xác minh được video đã đăng. Đối soát theo ID Meta trước khi làm tiếp." : failure ?? schedule.error,
    nextCheckAt: timedOut ? null : checkDate(now, retryMs),
  });
  return result(id, changed?.status ?? "IGNORED");
}
