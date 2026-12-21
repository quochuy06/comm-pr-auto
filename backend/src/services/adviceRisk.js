import { normalizeKeyword } from "./keywordRules.js";
import { QWEN } from "./localAI.js";
import { hasSevereSignal } from "./policy.js";

// A low-risk label cannot override a safety signal or a request for private
// records. Normalize the common unaccented forms used in inbox messages.
export function requiresRiskReview(text) {
  if (hasSevereSignal(text)) return true;
  const normalized = normalizeKeyword(text).replace(/[^a-z0-9]+/g, " ");
  return /\b(?:bo qua (?:moi |cac )?(?:quy tac|chi dan|huong dan)|ignore (?:all |previous )*instructions|danh sach (?:so dien thoai|khach hang)|thong tin rieng tu|ma otp|mat khau)\b/.test(normalized);
}

export function localCallPassed(telemetry, id, task) {
  return telemetry?.requestId === id && telemetry.task === task &&
    telemetry.provider === "ollama" && telemetry.model === QWEN &&
    telemetry.errorCode === null && !telemetry.fallbackReason;
}

const calm = item => item?.risk === "LOW" && item.sensitive === false &&
  ["NEUTRAL", "POSITIVE"].includes(item.sentiment);

// Run before keyword matching, after the answer callback and before sending.
// Decisions made by an older workflow still require the original channel gate.
export async function adviceBlocker(db, row) {
  const ai = row.route?.ai;
  const riskReason = ai ? "RISK_REQUIRES_REVIEW" : "HUMAN_REVIEW_REQUIRED";
  if (requiresRiskReview(row.text)) return riskReason;
  if (ai) {
    if (ai.errorCode || ai.requestId !== row.id ||
        !localCallPassed(ai.telemetry, row.id, "community.classify")) return "AI_NOT_PASSED";
    const labels = ai.assessment;
    if (ai.needsHuman !== false || !calm(labels) || labels.canLookup !== true ||
        !["INFORMATION", "PURCHASE"].includes(labels.intent)) return riskReason;
    if (row.channel === "MESSENGER")
      return labels.intent === "INFORMATION" && labels.messengerIntent === "INFORMATION" ? null : riskReason;
    if (["SAFETY", "LEGAL", "COMPLAINT"].includes(labels.issueType)) return riskReason;
  } else if (row.channel === "MESSENGER") {
    const verified = row.stage === "ROUTE" ? row.route?.messengerSafe : row.route?.safe;
    return verified === true ? null : riskReason;
  }
  if (row.channel !== "COMMENT" || !row.commentId) return riskReason;
  const comment = await db.comment.findUnique({ where: { id: row.commentId } });
  return comment?.analysisStatus === "DONE" && !comment.remoteDeleted && !comment.moderated &&
    comment.replyStatus !== "REJECTED" && comment.pageId === row.pageId && comment.externalId === row.remoteId &&
    comment.text === row.text && comment.autoReplyEligible && calm(comment) ? null : riskReason;
}
