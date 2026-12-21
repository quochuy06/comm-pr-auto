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
      mode: advice?.mode ?? "SEMI_AUTO" });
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

export async function verifyAnswerCallback(tx, snapshot, attempt, payload) {
  const { requestId, documentId } = snapshot.context;
  if (!isDeepStrictEqual(snapshot.context, payload.context)) throw conflict();
  const answer = attempt.receipt?.pendingAnswer;
  if (payload.status === "FAILED" || payload.status === "CANCELLED") {
    const code = answer?.errorCode || payload.error?.code || "ANSWER_CANCELLED";
    return answer?.errorCode ? answer : stop(requestId, code);
  }
  if (!answer || answer.errorCode || payload.status !== "SUCCEEDED" ||
      answer.requestId !== requestId || !isDeepStrictEqual(payload.result, answer) ||
      !isDeepStrictEqual(payload.sources, answer.sources.map(({ id, version, pageId }) => ({ id, version, pageId }))))
    throw conflict();
  if (answer.status === "SUFFICIENT" && !await currentAnswerSources(tx, snapshot.pageId, answer.sources, { documentId, reply: answer.reply }))
    return { ...answer, ...stop(requestId, "SOURCE_CHANGED"), telemetry: answer.telemetry, retrieval: answer.retrieval };
  return answer;
}

// Re-check at read time too. Never serve a stale excerpt from an old receipt.
export async function answerForDisplay(db, snapshot, receipt) {
  const answer = receipt?.result ?? receipt?.answer;
  if (!answer || answer.requestId !== snapshot.context.requestId) return null;
  if (answer.status === "SUFFICIENT" && !await currentAnswerSources(db, snapshot.pageId, answer.sources,
    { documentId: snapshot.context.documentId, reply: answer.reply })) return stop(answer.requestId, "SOURCE_CHANGED");
  return answer;
}
