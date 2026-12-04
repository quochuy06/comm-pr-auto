import { isDeepStrictEqual } from "node:util";
import { HttpError, choice, audit } from "../lib/errors.js";
import { periodDate } from "./replyEffectiveness.js";
import { summarizeKnowledgeGaps } from "./knowledgeGapMetrics.js";

export const knowledgeGapKind = "knowledge-gaps";
export async function captureKnowledgeGaps(db, pageId, input = {}, now = new Date()) {
  const from = periodDate(input.from, "Ngày bắt đầu");
  const to = periodDate(input.to, "Ngày kết thúc");
  const channel = choice(input.channel ?? "ALL", ["ALL", "COMMENT", "MESSENGER"], "Kênh");
  if (from >= to || to > now || to - from > 366 * 86400000)
    throw new HttpError(400, "Kỳ báo cáo phải kết thúc trong quá khứ và không dài quá 366 ngày.");
  const rows = await db.$queryRaw`
    WITH cohort AS (
      SELECT a.channel, coalesce(r."ruleId", a.route->>'ruleId') AS "ruleId",
        CASE
          WHEN r.reason IN ('KEYWORD_CONFLICT', 'KNOWLEDGE_CONFLICT', 'MISSING_APPROVED_SOURCES', 'AI_NOT_PASSED') THEN r.reason
          WHEN a.route->>'reason' = 'KEYWORD_CONFLICT' THEN 'KEYWORD_CONFLICT'
          WHEN r."sendStatus" = 'SENT' THEN 'SENT'
          WHEN r."sendStatus" = 'UNCERTAIN' THEN 'UNCERTAIN'
          WHEN r."sendStatus" = 'FAILED' THEN 'FAILED'
          WHEN r.decision = 'SKIPPED' OR a.mode = 'OFF' THEN 'SKIPPED'
          WHEN r.status = 'REJECTED' THEN 'REJECTED'
          WHEN r.decision = 'NEEDS_HUMAN' THEN 'NEEDS_HUMAN'
          WHEN r.decision = 'PENDING_APPROVAL' THEN 'PENDING_APPROVAL'
          ELSE 'PROCESSING'
        END AS reason
      FROM "AdviceInbound" a LEFT JOIN "ReplyDecision" r ON r."adviceKey" = a.id
        AND r."pageId" = a."pageId" AND r.channel = a.channel
      WHERE a."pageId" = ${pageId} AND a.channel IN ('COMMENT', 'MESSENGER')
        AND a."incomingAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND a."incomingAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND (${channel} = 'ALL' OR a.channel = ${channel})
    ) SELECT channel, "ruleId", reason, count(*)::int AS count FROM cohort
      GROUP BY channel, "ruleId", reason ORDER BY channel, "ruleId" NULLS FIRST, reason LIMIT 501`;
  if (rows.length > 500) throw new HttpError(422, "Báo cáo có quá nhiều nhóm. Hãy chọn kỳ ngắn hơn hoặc một kênh.");
  return { pageId, period: { from: from.toISOString(), to: to.toISOString() }, channel, capturedAt: now.toISOString(), rows };
}

export function saveKnowledgeGapReport(db, { jobId, entityId, result } = {}) {
  if (typeof jobId !== "string" || typeof entityId !== "string") throw new HttpError(400, "Callback báo cáo không hợp lệ.");
  return db.$transaction(async tx => {
    const artifact = await tx.workflowArtifact.findFirst({ where: { id: entityId, kind: knowledgeGapKind, latestJobId: jobId, status: "PROCESSING" } });
    if (!artifact) return false;
    if (!isDeepStrictEqual(result, summarizeKnowledgeGaps(artifact.input))) throw new HttpError(400, "Kết quả không khớp snapshot báo cáo.");
    const changed = await tx.workflowJob.updateMany({ where: { id: jobId, kind: knowledgeGapKind, entityId, status: "RUNNING" }, data: { status: "SUCCEEDED" } });
    if (!changed.count) return false;
    await tx.workflowArtifact.update({ where: { id: entityId }, data: { status: "COMPLETED", result } });
    await audit(tx, "SYSTEM", "KNOWLEDGE_GAP_REPORT_READY", entityId);
    return true;
  });
}
