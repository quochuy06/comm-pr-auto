import { currentAdviceConfig, adviceRuntimeEnabled } from "./automationMode.js";
import { isDeepStrictEqual } from "node:util";
import { HttpError } from "../lib/errors.js";
import { draftKnowledgeAnswer, currentAnswerSources } from "./knowledgeAnswer.js";

const conflict = () => new HttpError(409, "Yêu cầu không khớp lần chạy hiện tại.");
export const waitingForAnswer = "hybrid:waiting";
const running = "hybrid:generating";

function stop(requestId, code) {
  const reason = code === "SOURCE_CHANGED" ? "Nguồn đã thay đổi. Hãy tra cứu lại." : "Không thể xác minh câu trả lời. Cần người duyệt.";
  return { requestId, status: "INSUFFICIENT", reason, reply: null, sources: [], sourceVersions: [],
    review: { grounded: false, reason }, needsHuman: true, errorCode: code, telemetry: null, retrieval: null };
}

// Only trusted persisted input reaches Ollama. Claim without holding a transaction
// over inference. A repeated webhook can resume a staged answer but cannot resubmit it.
export async function runAnswerStep(db, input, draft = draftKnowledgeAnswer) {
  const { jobId, attemptId, requestId, pageId } = input ?? {};
  if (![jobId, attemptId, requestId, pageId].every(v => typeof v === "string" && v && v.length <= 128))
    throw new HttpError(400, "Thiếu mã yêu cầu.");
  const job = await db.workflowJob.findUnique({ where: { id: jobId },
    include: { attempts: { where: { id: attemptId } } } });
  const env = job?.contractSnapshot, attempt = job?.attempts[0];
  if (!attempt || job.kind !== "knowledge.answer" || job.currentAttemptId !== attemptId ||
      env?.pageId !== pageId || env.context.requestId !== requestId) throw conflict();
  if (attempt.receipt?.status) return { requestId, duplicate: true };
  if (job.status !== "RUNNING" || attempt.leaseUntil <= new Date()) throw conflict();
  if (attempt.receipt?.pendingAnswer) return attempt.receipt.pendingAnswer;
  const claim = await db.workflowAttempt.updateMany({
    where: { id: attemptId, jobId, providerJobId: waitingForAnswer, leaseUntil: { gt: new Date() } },
    data: { providerJobId: running },
  });
  if (!claim.count) return { requestId, duplicate: true };
  const start = performance.now();
  let answer;
  try {
    const advice = await db.adviceInbound.findFirst({ where: { answerJobId: jobId } });
    if (advice) {
      if (!adviceRuntimeEnabled() || advice.pageId !== pageId || advice.id !== requestId ||
          advice.stage !== "REVIEW" || advice.mode === "OFF" || advice.configVersion !== env.versions.config ||
          advice.text !== env.context.question || advice.channel !== env.context.channel)
        throw conflict();
      await currentAdviceConfig(db, advice);
    }
    answer = await draft(db, { pageId, question: env.context.question, documentId: env.context.documentId, requestId,
      channel: advice?.channel, mode: advice?.mode ?? "SEMI_AUTO" });
  } catch (error) {
    answer = stop(requestId, error.status === 409 ? "ADVICE_CONFIG_CHANGED" : "ANSWER_UNAVAILABLE");
  }
  answer.elapsedMs = Math.round(performance.now() - start);
  await db.$transaction(async tx => {
    const [live] = await tx.$queryRaw`SELECT status FROM "WorkflowJob" WHERE id = ${jobId} AND "currentAttemptId" = ${attemptId} FOR UPDATE`;
    if (live?.status !== "RUNNING") throw conflict();
    const saved = await tx.workflowAttempt.updateMany({
      where: { id: attemptId, jobId, providerJobId: running, leaseUntil: { gt: new Date() } },
      data: { receipt: { pendingAnswer: answer }, providerJobId: "hybrid:staged" },
    });
    if (!saved.count) throw conflict();
  });
  return answer;
}

// A composed answer keeps every quoted chunk in the staged result. Its
// envelope cites each version only once, in first-appearance order.
function callbackReferences(snapshot, answer) {
  const { sources } = answer;
  if (!Array.isArray(sources)) throw conflict();
  if (!sources.some(s => s && Object.hasOwn(s, "quote")))
    return sources.map(({ id, version, pageId }) => ({ id, version, pageId }));
  if (snapshot.context.channel !== "MESSENGER" || answer.status !== "SUFFICIENT" ||
      answer.review?.grounded !== true || sources.length > 3) throw conflict();
  const chunks = new Set(), versions = new Map();
  for (const source of sources) {
    if (!source?.chunkId || chunks.has(source.chunkId) || source.pageId !== snapshot.pageId ||
        !source.documentId || (snapshot.context.documentId && source.documentId !== snapshot.context.documentId) ||
        !source.id || !Number.isSafeInteger(source.version) || source.version < 1 ||
        typeof source.quote !== "string" || !source.quote.trim() || typeof source.excerpt !== "string" ||
        !source.excerpt.split(/\r?\n/).some(line => line.trim() === source.quote)) throw conflict();
    chunks.add(source.chunkId);
    const prior = versions.get(source.id);
    if (!prior) versions.set(source.id, source);
    else if (prior.documentId !== source.documentId || prior.version !== source.version) throw conflict();
  }
  const refs = [...versions.values()].map(({ id, version }) => ({ id, version }));
  if (!isDeepStrictEqual(answer.sourceVersions, refs)) throw conflict();
  return refs.map(ref => ({ ...ref, pageId: snapshot.pageId }));
}

export async function verifyAnswerCallback(tx, snapshot, attempt, payload) {
  const { requestId, documentId, question, channel } = snapshot.context;
  if (!isDeepStrictEqual(snapshot.context, payload.context)) throw conflict();
  const answer = attempt.receipt?.pendingAnswer;
  if (payload.status === "FAILED" || payload.status === "CANCELLED") {
    const code = answer?.errorCode || payload.error?.code || "ANSWER_CANCELLED";
    return answer?.errorCode ? answer : stop(requestId, code);
  }
  if (!answer || answer.errorCode || payload.status !== "SUCCEEDED" ||
      answer.requestId !== requestId || !isDeepStrictEqual(payload.result, answer) ||
      !isDeepStrictEqual(payload.sources, callbackReferences(snapshot, answer)))
    throw conflict();
  if (answer.status === "SUFFICIENT" && !await currentAnswerSources(tx, snapshot.pageId, answer.sources,
    { documentId, question, channel, requestId, reply: answer.reply }))
    return { ...answer, ...stop(requestId, "SOURCE_CHANGED"), telemetry: answer.telemetry, retrieval: answer.retrieval };
  return answer;
}

// Re-check at read time too. Never serve a stale excerpt from an old receipt.
export async function answerForDisplay(db, snapshot, receipt) {
  const answer = receipt?.result ?? receipt?.answer;
  const { documentId, question, channel } = snapshot.context;
  if (!answer || answer.requestId !== snapshot.context.requestId) return null;
  if (answer.status === "SUFFICIENT" && !await currentAnswerSources(db, snapshot.pageId, answer.sources,
    { documentId, question, channel, requestId: answer.requestId, reply: answer.reply })) return stop(answer.requestId, "SOURCE_CHANGED");
  return answer;
}
