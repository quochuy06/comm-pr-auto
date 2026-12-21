import { currentAdviceConfig } from "./automationMode.js";
import { classifyInbound } from "./classificationModel.js";
import { commentAnalysisPending } from "./replyAdvice.js";

// The worker supplies only the inbound ID. The page, mode, text and inference
// result always come from the backend, never from the workflow payload.
export async function classifyAdvice(db, id, channel, { classify = classifyInbound, now = new Date() } = {}) {
  const row = await db.adviceInbound.findUnique({ where: { id } });
  if (!row || row.channel !== channel) return null;
  const stage = channel === "COMMENT" ? "COMMENT_TRIAGE" : "CLASSIFY";
  const progress = { requestId: id, stage: row.stage };
  if (row.stage !== stage) return { ...progress, ...row.route?.ai, duplicate: true };
  const where = { id, channel, stage, updatedAt: row.updatedAt };
  const expired = row.route?.classificationPending === true;
  if (expired && now - row.updatedAt < 60000) return { ...progress, duplicate: true };
  if (channel === "COMMENT" && !expired && await commentAnalysisPending(db, row, now)) {
    await db.adviceInbound.updateMany({ where, data: { updatedAt: now } });
    return progress;
  }

  // Claim before inference, without keeping a DB transaction open. Abandoned
  // claims go to human review after one minute rather than repeating the call.
  const stamp = new Date(Math.max(+row.updatedAt + 1, +now));
  const claim = await db.adviceInbound.updateMany({
    where, data: { route: { classificationPending: true }, updatedAt: stamp },
  });
  if (!claim.count) return { ...progress, duplicate: true };

  const failed = errorCode => ({ assessment: null, telemetry: null, needsHuman: true, errorCode });
  let result;
  try {
    await currentAdviceConfig(db, row);
    if (expired) result = failed("LOCAL_TIMEOUT");
    else if (channel === "MESSENGER" && now - row.incomingAt >= 86400000)
      result = failed("MESSENGER_WINDOW_CLOSED");
    else result = await classify({ requestId: id, channel, mode: row.mode, text: row.text });
  } catch (error) {
    result = failed(error.status === 409 ? "ADVICE_CONFIG_CHANGED" : "AI_UNAVAILABLE");
  }
  const ai = {
    requestId: id, assessment: result.assessment?.sentiment ? result.assessment : null,
    telemetry: result.telemetry ?? null, errorCode: result.errorCode ?? null,
    needsHuman: result.needsHuman !== false,
  };
  const saved = await db.adviceInbound.updateMany({
    where: { ...where, updatedAt: stamp }, data: { stage: "ROUTE", route: { ai } },
  });
  return saved.count ? { ...ai, stage: "ROUTE" } : { ...progress, duplicate: true };
}
