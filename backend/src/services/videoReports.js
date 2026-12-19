import { isDeepStrictEqual } from "node:util";
import { HttpError, audit } from "../lib/errors.js";
import { periodDate } from "./replyEffectiveness.js";
import { validateVideoSnapshot, generationMetrics, publicationMetrics, videoReport } from "./videoReportMetrics.js";

export const videoReportKind = "video-effectiveness";

// Never infer a charge from the prompt, clip duration, a sandbox quote or a failed request.
function confirmedCharge(job) {
  if (job.attempts.length !== 1) return null;
  const { id, providerJobId, receipt } = job.attempts[0];
  const bill = receipt?.billing;
  if (!providerJobId || receipt?.jobId !== job.id || receipt.attemptId !== id ||
      bill?.providerJobId !== providerJobId || bill.currency !== "USD" || bill.status !== "CONFIRMED" ||
      typeof bill.receiptId !== "string" || !bill.receiptId.trim()) return null;
  return Number.isSafeInteger(bill.amountMicros) && bill.amountMicros >= 0 ? bill.amountMicros : null;
}

function jobRow(job) {
  const status = job.videoAsset.provider === "mock" ? "MOCK" : job.videoAsset.status;
  const elapsed = job.updatedAt - job.createdAt;
  const errors = ["SUBMIT_FAILED", "PROVIDER_TIMEOUT", "PROVIDER_FAILED", "PROVIDER_NO_JOB", "MP4_INVALID"];
  return { status, elapsedMs: status === "SUCCEEDED" && elapsed >= 0 ? elapsed : null,
    error: status === "FAILED" ? (errors.includes(job.error) ? job.error : "OTHER") : null,
    usdMicros: status === "MOCK" ? null : confirmedCharge(job) };
}

function scheduleRow(row, snapshots) {
  const imported = row.job.kind === "video.import";
  let status = row.status;
  if (status === "PUBLISHED" && (!row.verifiedAt || !row.externalVideoId || !row.publishAttemptedAt)) status = "UNCERTAIN";
  if (!["PUBLISHED", "UNCERTAIN", "FAILED", "CANCELLED"].includes(status)) status = "PENDING";
  const sample = status === "PUBLISHED" && snapshots.get(row.externalPostId);
  let snapshot = null;
  if (sample && sample.capturedAt >= row.verifiedAt) {
    // One cumulative sample per Page post, even if two schedule records reference it.
    snapshots.delete(row.externalPostId);
    snapshot = { capturedAt: sample.capturedAt.toISOString() };
    for (const k of ["views", "reactions", "comments", "shares"]) {
      const n = sample.metrics?.[k];
      snapshot[k] = Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
  }
  return { status, imported, snapshot };
}

export async function captureVideoReport(db, pageId, input, now = new Date()) {
  const from = periodDate(input?.from, "Ngày bắt đầu");
  const to = periodDate(input?.to, "Ngày kết thúc");
  if (from >= to || to > now || to - from > 366 * 86400000)
    throw new HttpError(400, "Kỳ báo cáo phải kết thúc trong quá khứ và không dài quá 366 ngày.");
  const range = { gte: from, lt: to };
  return db.$transaction(async tx => {
    const jobs = await tx.workflowJob.findMany({
      where: { kind: "video.generate", createdAt: range, contractSnapshot: { path: ["pageId"], equals: pageId },
        videoAsset: { isNot: null } },
      select: { id: true, createdAt: true, updatedAt: true, error: true,
        videoAsset: { select: { status: true, provider: true } },
        attempts: { take: 2, select: { id: true, providerJobId: true, receipt: true } } },
      orderBy: { id: "asc" }, take: 501,
    });
    // Publication has its own Page binding, including imported MP4s without a generation job.
    const schedules = await tx.videoSchedule.findMany({
      where: { pageId, target: "FACEBOOK_PAGE", scheduledAt: range },
      select: { status: true, verifiedAt: true, publishAttemptedAt: true, externalPostId: true,
        externalVideoId: true, job: { select: { kind: true } } },
      orderBy: [{ verifiedAt: "asc" }, { id: "asc" }], take: 501,
    });
    if (jobs.length > 500 || schedules.length > 500)
      throw new HttpError(422, "Có hơn 500 tác vụ hoặc lịch video. Hãy chọn kỳ ngắn hơn.");
    const ids = schedules.filter(s => s.status === "PUBLISHED" && s.externalPostId?.startsWith(pageId + "_"))
      .map(s => s.externalPostId);
    const posts = ids.length ? await tx.postSchedule.findMany({
      where: { pageId, target: "FACEBOOK", status: "PUBLISHED", externalPostId: { in: ids } },
      select: { externalPostId: true, metricSnapshots: { where: { capturedAt: range },
        orderBy: [{ capturedAt: "desc" }, { id: "desc" }], take: 1, select: { capturedAt: true, metrics: true } } },
    }) : [];
    const snapshots = new Map(posts.map(p => [p.externalPostId, p.metricSnapshots[0]]));
    const snapshot = { pageId, period: { from: from.toISOString(), to: to.toISOString() },
      capturedAt: now.toISOString(), jobs: jobs.map(jobRow), schedules: schedules.map(s => scheduleRow(s, snapshots)) };
    validateVideoSnapshot(snapshot);
    return snapshot;
  }, { isolationLevel: "RepeatableRead" });
}

export function saveVideoReport(db, pageId, { jobId, entityId, result } = {}) {
  if (![jobId, entityId].every(v => typeof v === "string" && v.length > 0))
    throw new HttpError(400, "Callback báo cáo video không hợp lệ.");
  return db.$transaction(async tx => {
    const where = { id: entityId, kind: videoReportKind, latestJobId: jobId, status: "PROCESSING" };
    const artifact = await tx.workflowArtifact.findFirst({ where });
    if (!artifact || artifact.input.pageId !== pageId) return false;
    const input = artifact.input;
    validateVideoSnapshot(input);
    const expected = videoReport(input, generationMetrics(input.jobs), publicationMetrics(input.schedules));
    if (!isDeepStrictEqual(result, expected)) throw new HttpError(400, "Kết quả không khớp dữ liệu video đã chụp.");
    const claimed = await tx.workflowJob.updateMany({
      where: { id: jobId, entityId, kind: videoReportKind, status: "RUNNING" }, data: { status: "SUCCEEDED" },
    });
    if (!claimed.count) return false;
    const updated = await tx.workflowArtifact.updateMany({ where, data: { result: expected, status: "COMPLETED" } });
    if (!updated.count) throw new HttpError(409, "Đã có yêu cầu báo cáo mới.");
    await audit(tx, "SYSTEM", "VIDEO_REPORT_READY", entityId);
    return true;
  });
}
