import { currentAnswerSources } from "./knowledgeAnswer.js";
import { localCallPassed, requiresRiskReview } from "./adviceRisk.js";

function validVersions(sources, pageId) {
  return Array.isArray(sources) && sources.length > 0 && sources.length <= 5 &&
    sources.every(s => typeof s?.id === "string" && s.id && Number.isSafeInteger(s.version) && s.version > 0 &&
      (s.pageId === undefined || s.pageId === pageId)) && new Set(sources.map(s => s.id)).size === sources.length;
}

function sameReferences(sources, versions, pageId) {
  return validVersions(sources, pageId) && sources.length === versions.length &&
    sources.every(s => s.pageId === pageId && versions.some(v => v.id === s.id && v.version === s.version));
}

// Earlier receipts contain version references only. Never allow these to
// substitute for chunk evidence on a request classified by the hybrid flow.
async function legacyVersionsActive(db, pageId, sources, documentId) {
  if (!validVersions(sources, pageId)) return false;
  const count = await db.knowledgeVersion.count({ where: { OR: sources.map(s => ({
    id: s.id, version: s.version, status: "APPROVED", ...(documentId ? { documentId } : {}),
    document: { pageId, archivedAt: null, deletedAt: null, activeVersionId: s.id },
  })) } });
  return count === sources.length;
}

export async function answerBlocker(db, row, job) {
  const { id, route, pageId } = row;
  const attempt = job?.attempts?.[0];
  const receipt = attempt?.receipt;
  const result = receipt?.result;
  const envelope = job?.contractSnapshot;
  if (job?.error === "SOURCE_CHANGED" || result?.errorCode === "SOURCE_CHANGED") return "SOURCE_CHANGED";
  if (job?.status !== "SUCCEEDED" || job.kind !== "knowledge.answer" || job.entityId !== id ||
      job.id !== row.answerJobId || envelope?.pageId !== pageId || envelope?.correlationId !== id ||
      envelope.context?.requestId !== id || envelope.context.channel !== row.channel ||
      envelope.context.question !== row.text || envelope.versions?.config !== row.configVersion ||
      attempt?.id !== job.currentAttemptId || receipt?.attemptId !== attempt?.id ||
      receipt?.jobId !== job.id || receipt.status !== "SUCCEEDED" || !result || result.errorCode)
    return "AI_NOT_PASSED";
  if (!route.ai && result.requestId !== undefined) return "AI_NOT_PASSED";
  if (result.status === "CONFLICT") return "KNOWLEDGE_CONFLICT";
  if (result.status === "INSUFFICIENT") return "MISSING_APPROVED_SOURCES";
  if (result.status !== "SUFFICIENT" || result.review?.grounded !== true || typeof result.reply !== "string" ||
      !result.reply.trim() || result.reply.length > 2000 || result.needsHuman === true) return "AI_NOT_PASSED";
  if (requiresRiskReview(result.reply)) return "RISK_REQUIRES_REVIEW";
  const refs = result.sourceVersions;
  if (!validVersions(refs, pageId) || !sameReferences(receipt.sources, refs, pageId)) return "SOURCE_CHANGED";
  if (route.ai) {
    if ((receipt.requestId !== undefined && receipt.requestId !== id) ||
        result.requestId !== id || result.needsHuman !== false || result.errorCode !== null ||
        !localCallPassed(result.telemetry, id, "knowledge.answer")) return "AI_NOT_PASSED";
    if (!sameReferences(result.sources, refs, pageId) ||
        !await currentAnswerSources(db, pageId, result.sources, { documentId: route.documentId, reply: result.reply }))
      return "SOURCE_CHANGED";
  } else if (!await legacyVersionsActive(db, pageId, refs, route.documentId)) return "SOURCE_CHANGED";
  return null;
}

export async function snapshotCurrent(db, record) {
  const { advice, pageId, sourceSnapshot: snapshot } = record;
  if (!advice || advice.pageId !== pageId || advice.channel !== record.channel ||
      advice.text !== record.inboundText || advice.remoteId !== record.inboundId ||
      advice.mode !== record.mode || advice.id !== record.adviceKey) return false;
  if (record.decision === "READY_TO_SEND" &&
      (record.mode !== "AUTO" || requiresRiskReview(record.replyText))) return false;
  // A literal keyword response has no document. It requires a current rule
  // and explicit human review, never automatic delivery.
  if (!advice.answerJobId) return Boolean(advice.route?.literalReply && !advice.route.documentId &&
    record.ruleId && record.ruleId === advice.route.ruleId && record.decision === "PENDING_APPROVAL");
  if (snapshot?.pageId !== pageId) return false;
  const documentId = advice.route?.documentId;
  if (!advice.route?.ai) return legacyVersionsActive(db, pageId, snapshot.sources, documentId);
  if (snapshot.requestId !== advice.id || !localCallPassed(snapshot.answerTelemetry, advice.id, "knowledge.answer"))
    return false;
  // Human reviewers can rephrase an answer but cannot bypass source freshness.
  const reply = record.decision === "READY_TO_SEND" ? record.replyText : undefined;
  return currentAnswerSources(db, pageId, snapshot.sources, { documentId, reply });
}
