import { HttpError, audit } from "../lib/errors.js";

export function summarizeReportSnapshot(metrics) {
  const counts = ["createdPosts", "publishedPosts", "rejectedPosts", "alerts", "comments", "analyzedComments", "negativeComments"];
  if (!metrics || counts.some(key => !Number.isSafeInteger(metrics[key]) || metrics[key] < 0)
    || metrics.negativeComments > metrics.analyzedComments || metrics.analyzedComments > metrics.comments
    || metrics.rejectedPosts > metrics.createdPosts
    || (metrics.negativeRate != null && (!metrics.analyzedComments || !Number.isFinite(metrics.negativeRate)
      || metrics.negativeRate < 0 || metrics.negativeRate > 100))) {
    throw new HttpError(409, "Số liệu đã lưu thiếu hoặc không nhất quán. Không thể tổng hợp báo cáo.");
  }

  const { createdPosts, publishedPosts, rejectedPosts, alerts, comments, analyzedComments, negativeComments } = metrics;
  const legacy = !Object.hasOwn(metrics, "simulatorComments");
  const lines = [
    legacy ? "Báo cáo cũ có thể gộp nhiều Page và dữ liệu giả lập." : "Số liệu dưới đây không gồm dữ liệu giả lập.",
    `Trong kỳ có ${createdPosts} bài được tạo và ${publishedPosts} bài được đăng. Số bài bị từ chối trong nhóm bài mới là ${rejectedPosts}.`,
    `Ghi nhận ${alerts} cảnh báo và ${comments} bình luận.`,
    analyzedComments
      ? `Trong ${analyzedComments} bình luận đã phân tích, ${negativeComments} bình luận có nội dung tiêu cực hoặc nghiêm trọng.`
      : "Chưa có bình luận được phân tích nên chưa xác định được tỷ lệ tiêu cực.",
  ];
  const recommendations = [];
  if (alerts || negativeComments) recommendations.push("Rà soát các cảnh báo hoặc bình luận tiêu cực trong kỳ.");
  if (comments > analyzedComments) recommendations.push(`Kiểm tra ${comments - analyzedComments} bình luận chưa được phân tích tại thời điểm ghi nhận.`);
  return { summary: lines.join(" "), recommendations };
}

// Take the same lock as AI retry. All changes roll back together on a stale or invalid snapshot.
export async function recoverCampaignReport(db, id, actor, pageId) {
  const claimed = await db.workflowArtifact.updateMany({
    where: { id, kind: "report", status: "FAILED" }, data: { status: "PROCESSING" },
  });
  if (!claimed.count) throw new HttpError(409, "Chỉ có thể tổng hợp lại báo cáo chiến dịch đã thất bại.");
  const { input, campaignId, latestJobId } = await db.workflowArtifact.findUniqueOrThrow({ where: { id } });
  const failed = latestJobId && await db.workflowJob.findFirst({
    where: { id: latestJobId, kind: "report", entityId: id, status: "FAILED" }, select: { id: true },
  });
  if (!failed || !campaignId || input?.campaign?.id !== campaignId
    || !(Date.parse(input.period?.from) < Date.parse(input.period?.to)) || !Number.isFinite(Date.parse(input.capturedAt))) {
    throw new HttpError(409, "Không xác minh được tác vụ gốc hoặc kỳ báo cáo đã lưu.");
  }
  // Old reports did not distinguish Page and simulator. Never attribute those counts to the current Page.
  const scoped = Object.hasOwn(input.metrics ?? {}, "simulatorComments");
  if ((scoped || input.pageId != null) && input.pageId !== pageId) {
    throw new HttpError(404, "Không tìm thấy báo cáo cho Page này.");
  }
  const result = summarizeReportSnapshot(input.metrics);
  const job = await db.workflowJob.create({
    data: { kind: "report", mode: "SNAPSHOT", entityId: id, status: "SUCCEEDED" },
  });
  const report = await db.workflowArtifact.update({
    where: { id }, data: { latestJobId: job.id, status: "PENDING_APPROVAL", result },
    select: { id: true, status: true, latestJobId: true },
  });
  await audit(db, actor, "REPORT_RECOVERED_FROM_SNAPSHOT", id, JSON.stringify({ failedJobId: failed.id, jobId: job.id }));
  return report;
}
