import { isDeepStrictEqual } from "node:util";
import { HttpError, choice, audit } from "../lib/errors.js";
import { summarizeReplyEffectiveness } from "./replyEffectivenessMetrics.js";

export const replyEffectivenessKind = "reply-effectiveness";
const day = 24 * 60 * 60 * 1000;

export function periodDate(value, label) {
  const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (typeof value !== "string" || !pattern.test(value))
    throw new HttpError(400, `${label} cần dùng ISO 8601 có múi giờ.`);
  const date = new Date(value);
  const calendarDate = new Date(value.slice(0, 10));
  if (!Number.isFinite(+date) || !Number.isFinite(+calendarDate) || calendarDate.toISOString().slice(0, 10) !== value.slice(0, 10))
    throw new HttpError(400, `${label} không hợp lệ.`);
  return date;
}

export async function captureReplyEffectiveness(db, pageId, input = {}, now = new Date()) {
  const from = periodDate(input?.from, "Ngày bắt đầu");
  const to = periodDate(input?.to, "Ngày kết thúc");
  const channel = choice(input?.channel ?? "ALL", ["ALL", "COMMENT", "MESSENGER"], "Kênh");
  if (from >= to || to > now || to - from > 366 * day)
    throw new HttpError(400, "Kỳ báo cáo phải kết thúc trong quá khứ và không dài quá 366 ngày.");

  // Aggregate in PostgreSQL before any data leaves the backend. Counts and sums
  // are obtained in a single snapshot regardless of incoming report volume.
  const rows = await db.$queryRaw`
    WITH cohort AS (
      SELECT a.channel, a.mode,
        CASE
          WHEN r."sendStatus" = 'SENT' AND r."reviewedAt" IS NOT NULL THEN 'SENT_REVIEWED'
          WHEN r."sendStatus" = 'SENT' AND r.decision = 'READY_TO_SEND' THEN 'SENT_AUTO'
          WHEN r."sendStatus" = 'SENT' THEN 'SENT_OTHER'
          WHEN r."sendStatus" = 'FAILED' THEN 'FAILED'
          WHEN r."sendStatus" = 'UNCERTAIN' THEN 'UNCERTAIN'
          WHEN r.status = 'REJECTED' THEN 'REJECTED'
          WHEN r."sendStatus" = 'SKIPPED' OR r.decision = 'SKIPPED' THEN 'SKIPPED'
          WHEN r."sendStatus" IN ('PENDING', 'SENDING') THEN 'QUEUED'
          WHEN r.decision = 'NEEDS_HUMAN' THEN 'TRANSFERRED'
          WHEN r.decision = 'PENDING_APPROVAL' THEN 'PENDING_REVIEW'
          ELSE 'PROCESSING'
        END AS outcome,
        CASE WHEN r."sendStatus" = 'SENT' AND r."attemptedAt" BETWEEN a."incomingAt" AND (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          THEN round(extract(epoch from (r."attemptedAt" - a."incomingAt")) * 1000)
        END AS "responseMs"
      FROM "AdviceInbound" a LEFT JOIN "ReplyDecision" r ON r."adviceKey" = a.id
        AND r."pageId" = a."pageId" AND r.channel = a.channel
      WHERE a."pageId" = ${pageId}
        AND a."incomingAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND a."incomingAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND a.channel IN ('COMMENT', 'MESSENGER') AND (${channel} = 'ALL' OR a.channel = ${channel})
        AND a.mode IN ('OFF', 'SEMI_AUTO', 'AUTO')
    )
    SELECT channel, mode, outcome, count(*)::int AS count, count("responseMs")::int AS "responseSamples",
      coalesce(sum("responseMs"), 0)::double precision AS "responseMs"
    FROM cohort GROUP BY channel, mode, outcome`;
  return { pageId, period: { from: from.toISOString(), to: to.toISOString() }, channel, capturedAt: now.toISOString(), rows };
}

export async function saveReplyEffectiveness(db, { jobId, entityId, result } = {}) {
  if (typeof jobId !== "string" || !jobId || typeof entityId !== "string" || !entityId)
    throw new HttpError(400, "Callback hiệu quả phản hồi không hợp lệ.");
  return db.$transaction(async tx => {
    const job = await tx.workflowJob.findFirst({ where: { id: jobId, kind: replyEffectivenessKind, entityId } });
    if (!job) throw new HttpError(404, "Không tìm thấy job hiệu quả phản hồi.");
    if (job.status !== "RUNNING") return false;
    const artifact = await tx.workflowArtifact.findFirst({
      where: { id: entityId, kind: replyEffectivenessKind, latestJobId: jobId, status: "PROCESSING" },
    });
    if (!artifact) return false;
    if (!isDeepStrictEqual(result, summarizeReplyEffectiveness(artifact.input)))
      throw new HttpError(400, "Kết quả không khớp snapshot hiệu quả phản hồi.");

    const claimed = await tx.workflowJob.updateMany({ where: { id: jobId, status: "RUNNING" }, data: { status: "SUCCEEDED" } });
    if (!claimed.count) return false;
    const changed = await tx.workflowArtifact.updateMany({
      where: { id: entityId, latestJobId: jobId, status: "PROCESSING" }, data: { result, status: "COMPLETED" },
    });
    if (!changed.count) {
      await tx.workflowJob.update({ where: { id: jobId }, data: { status: "CANCELLED" } });
      return false;
    }
    await audit(tx, "SYSTEM", "REPLY_EFFECTIVENESS_REPORT_READY", entityId);
    return true;
  });
}
