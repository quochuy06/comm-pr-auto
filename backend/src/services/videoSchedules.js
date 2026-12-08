import { randomUUID } from "node:crypto";
import { audit, HttpError } from "../lib/errors.js";
import { videoApproval } from "./videoApprovals.js";

export function videoScheduleApprovalCurrent(schedule, asset) {
  return !!schedule.approvedSha256 && schedule.approvedSha256 === videoApproval(asset)?.sha256;
}

export async function createVideoSchedule(db, {
  videoJobId, scheduledAt, pageId, caption = null, target = "FACEBOOK_PAGE", expectedSha256, createdBy = "system",
}) {
  if (typeof videoJobId !== "string" || !videoJobId)
    throw new HttpError(400, "Thiếu video job cần đặt lịch.");
  const when = new Date(scheduledAt);
  if (Number.isNaN(when.getTime()))
    throw new HttpError(400, "Thời điểm đặt lịch không hợp lệ.");
  if (when.getTime() <= Date.now())
    throw new HttpError(400, "Thời điểm đặt lịch phải ở tương lai.");
  if (target !== "FACEBOOK_PAGE")
    throw new HttpError(400, "Chỉ hỗ trợ đích FACEBOOK_PAGE.");
  if (typeof pageId !== "string" || !/^\d+$/.test(pageId))
    throw new HttpError(400, "Chưa cấu hình Facebook Page để đăng video.");
  if (caption != null && (typeof caption !== "string" || caption.length > 2200))
    throw new HttpError(400, "Caption video tối đa 2200 ký tự.");
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "VideoAsset" WHERE "jobId" = ${videoJobId} FOR SHARE`;
      const asset = await tx.videoAsset.findUnique({ where: { jobId: videoJobId } });
      if (!asset) throw new HttpError(404, "Không tìm thấy video job.");
      const approval = videoApproval(asset);
      if (!approval || expectedSha256 !== approval.sha256)
        throw new HttpError(409, "Chỉ đặt lịch cho đúng bản video đã được duyệt.");
      if (asset.width && asset.height && (asset.width < 540 || asset.height < 960 || asset.width * 16 !== asset.height * 9))
        throw new HttpError(409, "Facebook Reels yêu cầu khung dọc 9:16, từ 540 × 960.");
      const schedule = await tx.videoSchedule.create({
        data: {
          id: randomUUID(), videoJobId, approvedSha256: approval.sha256, scheduledAt: when, target,
          pageId, caption: caption?.trim() || null,
        },
      });
      await audit(tx, createdBy, "video_schedule.create", schedule.id, videoJobId);
      return getSchedule(tx, schedule.id);
    });
  } catch (e) {
    if (e.code === "P2002")
      throw new HttpError(409, "Video này đã có lịch đăng; không đặt trùng.");
    throw e;
  }
}

export async function cancelVideoSchedule(db, id, { by = "system" } = {}) {
  return db.$transaction(async (tx) => {
    const changed = await tx.videoSchedule.updateMany({
      where: {
        id, status: { in: ["PENDING", "UPLOADING", "UPLOADED", "FAILED"] }, publishAttemptedAt: null,
      },
      data: { status: "CANCELLED", nextCheckAt: null },
    });
    const schedule = await getSchedule(tx, id);
    if (schedule.status !== "CANCELLED")
      throw new HttpError(409, "Lịch đã bắt đầu xử lý; không hủy được nữa.");
    if (changed.count)
      await audit(tx, by, "video_schedule.cancel", id);
    return schedule;
  });
}

export async function getSchedule(db, id) {
  const schedule = await db.videoSchedule.findUnique({
    where: { id },
    include: { job: { include: { videoAsset: true } } },
  });
  if (!schedule) throw new HttpError(404, "Không tìm thấy lịch đăng video.");
  const asset = schedule.job.videoAsset;
  return {
    id: schedule.id,
    videoJobId: schedule.videoJobId,
    scheduledAt: schedule.scheduledAt,
    target: schedule.target,
    status: schedule.status,
    pageId: schedule.pageId,
    caption: schedule.caption,
    permalink: schedule.permalink,
    publishedAt: schedule.publishedAt,
    verifiedAt: schedule.verifiedAt,
    cancelable: !schedule.publishAttemptedAt && ["PENDING", "UPLOADING", "UPLOADED", "FAILED"].includes(schedule.status),
    error: schedule.error,
    approvalCurrent: videoScheduleApprovalCurrent(schedule, asset),
    video: asset
      ? { status: asset.status, url: asset.filePath, duration: asset.duration, width: asset.width, height: asset.height }
      : null,
    createdAt: schedule.createdAt,
  };
}

export async function listVideoSchedules(db, { status } = {}) {
  const rows = await db.videoSchedule.findMany({
    where: status ? { status } : {},
    orderBy: { scheduledAt: "asc" },
    take: 100,
  });
  return Promise.all(rows.map((r) => getSchedule(db, r.id)));
}
