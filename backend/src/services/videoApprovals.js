import { audit, HttpError } from "../lib/errors.js";

const sha256 = /^[a-f0-9]{64}$/;

export function videoApproval(asset) {
  if (asset?.status !== "SUCCEEDED" || !asset.filePath || !sha256.test(asset.sha256 || "") ||
      asset.approvedSha256 !== asset.sha256 || !asset.approvedBy || !asset.approvedAt)
    return null;
  return { sha256: asset.approvedSha256, reviewedBy: asset.approvedBy, reviewedAt: asset.approvedAt };
}

export async function approveVideo(db, jobId, { expectedSha256, reviewedBy }) {
  if (typeof expectedSha256 !== "string" || !sha256.test(expectedSha256))
    throw new HttpError(400, "Cần mã SHA-256 của bản video đã xem.");
  if (!reviewedBy) throw new HttpError(400, "Thiếu người duyệt video.");
  return db.$transaction(async (tx) => {
    // Serialize reviews of the same asset and any concurrent replacement.
    await tx.$queryRaw`SELECT "id" FROM "VideoAsset" WHERE "jobId" = ${jobId} FOR UPDATE`;
    const asset = await tx.videoAsset.findUnique({ where: { jobId } });
    if (!asset) throw new HttpError(404, "Không tìm thấy tác vụ video.");
    if (asset.status !== "SUCCEEDED" || !asset.filePath || !asset.sha256)
      throw new HttpError(409, "Chỉ duyệt video đã sinh xong và có tệp kết quả.");
    if (asset.sha256 !== expectedSha256)
      throw new HttpError(409, "Video đã thay đổi; hãy xem lại bản hiện tại trước khi duyệt.");
    const existing = videoApproval(asset);
    if (existing) return existing;
    const approvedAt = new Date();
    await tx.videoAsset.update({
      where: { jobId },
      data: { approvedSha256: expectedSha256, approvedBy: reviewedBy, approvedAt },
    });
    await audit(tx, reviewedBy, "video_asset.approve", jobId, expectedSha256);
    return { sha256: expectedSha256, reviewedBy, reviewedAt: approvedAt };
  });
}
