import { HttpError } from "../lib/errors.js";
import { adviceBlocker, localCallPassed, requiresRiskReview } from "./adviceRisk.js";
import { adviceRuntimeEnabled, currentAdviceConfig } from "./automationMode.js";
import { draftKnowledgeAnswer } from "./knowledgeAnswer.js";
import { generateJSON } from "./hybridAI.js";
import { normalizeKeyword } from "./keywordRules.js";

export function sameInbound(record) {
  const { advice } = record;
  return Boolean(advice && advice.id === record.adviceKey && advice.pageId === record.pageId &&
    advice.channel === record.channel && advice.mode === record.mode &&
    advice.text === record.inboundText && advice.remoteId === record.inboundId);
}

export function deliveryBlock(record, now = Date.now()) {
  if (!record.adviceKey || record.status !== "PENDING") return null;
  if (!sameInbound(record)) return "Nội dung gốc đã thay đổi. Hãy kiểm tra lại hội thoại.";
  if (record.channel === "MESSENGER") {
    const age = now - record.advice.incomingAt;
    if (!Number.isFinite(age) || age < -60000 || age >= 86400000)
      return "Đã hết thời hạn trả lời 24 giờ trên Messenger. Hãy chờ khách nhắn lại.";
  }
  if (!adviceRuntimeEnabled()) return "Kênh gửi phản hồi đang tắt.";
  return null;
}

// A screened purchase is deliberately excluded from automatic lookup. The only
// suggestion for it is an acknowledgement, restricted to private messages.
function isPurchase(record) {
  const { advice, sourceSnapshot } = record;
  const ai = advice?.route?.ai;
  const labels = ai?.assessment;
  return sameInbound(record) && advice.stage === "COMPLETE" && advice.channel === "MESSENGER" &&
    Boolean(advice.senderId) && advice.senderId !== advice.pageId && !advice.answerJobId &&
    !advice.route?.ruleId && !record.ruleId && advice.route?.safe === false &&
    advice.route.reason === "RISK_REQUIRES_REVIEW" && record.reason === advice.route.reason &&
    sourceSnapshot?.requestId === advice.id && sourceSnapshot.pageId === advice.pageId &&
    ai?.requestId === advice.id && ai.errorCode === null && ai.needsHuman === true &&
    localCallPassed(ai.telemetry, advice.id, "community.classify") &&
    labels?.intent === "PURCHASE" && ["NEUTRAL", "POSITIVE"].includes(labels.sentiment) &&
    (labels.risk === "MEDIUM" || (labels.risk === "LOW" && labels.sensitive === false)) &&
    labels.canLookup === false && !requiresRiskReview(advice.text);
}

export function suggestionKind(record) {
  if (!record.adviceKey || record.status !== "PENDING" || record.sendStatus || record.attemptedAt ||
      !["NEEDS_HUMAN", "PENDING_APPROVAL"].includes(record.decision) || deliveryBlock(record)) return null;
  if (isPurchase(record)) return "ACKNOWLEDGEMENT";
  const { advice, sourceSnapshot } = record;
  if (advice.stage === "COMPLETE" && advice.answerJobId && advice.route?.safe === true &&
      !advice.route.reason && advice.route.ai?.needsHuman === false && advice.text.length <= 1000 &&
      sourceSnapshot?.requestId === advice.id && sourceSnapshot.pageId === advice.pageId &&
      ["MODE_REQUIRES_REVIEW", "MISSING_APPROVED_SOURCES", "AI_NOT_PASSED", "REVIEWER_REQUESTED_DRAFT"].includes(record.reason))
    return "KNOWLEDGE";
  return null;
}

const acknowledgements = new Map([
  ["CHECK", "Dạ, cảm ơn bạn đã nhắn. Bạn chờ một chút để bên mình kiểm tra yêu cầu nhé."],
  ["TIME", "Dạ, bạn muốn nhận món vào lúc nào để bên mình kiểm tra nhé?"],
  ["DELIVERY", "Dạ, mình đã nhận được tin nhắn của bạn. Bạn chờ mình kiểm tra xem có thể giao đến khu vực của bạn không nhé."],
  ["BOOKING", "Dạ, bạn chờ mình kiểm tra tình trạng bàn trống một chút nhé."],
  ["PICKUP", "Dạ, bạn muốn ghé lấy vào lúc nào để bên mình kiểm tra nhé?"],
]);

// Do not pass the customer's name, address, phone or raw message to the model.
// The model selects an appropriate next step, never a promise or an order.
async function suggestAcknowledgement(advice, generate, previous) {
  const input = normalizeKeyword(advice.text);
  const signals = {
    delivery: /\b(?:ship|giao|dia chi)\b/.test(input),
    booking: /\b(?:dat ban|giu ban|dat cho|giu cho)\b/.test(input),
    pickup: /\b(?:mang di|ghe lay|den lay)\b/.test(input),
  };
  const options = ["CHECK", ...Object.entries(signals).filter(([, on]) => on).map(([key]) => key.toUpperCase())];
  if (options.length === 1 && !/\b(?:luc|bay gio|ngay|phut|gio|\d{1,2}h\d*)\b/.test(input)) options.push("TIME");
  const choices = options.filter(key => options.length === 1 || key !== previous);
  const schema = { type: "object", properties: { reply: { type: "string", enum: choices } },
    required: ["reply"], additionalProperties: false };
  const prompt = [
    "Chọn lời tiếp nhận phù hợp nhất với yêu cầu của khách. Ưu tiên đúng hình thức khách cần. Nếu chưa rõ, chọn CHECK khi có.",
    JSON.stringify({ signals, options: Object.fromEntries(choices.map(key => [key, acknowledgements.get(key)])) }),
    'Trả về JSON duy nhất {"reply":"mã lựa chọn"}.',
  ].join("\n");
  const result = await generate({ task: "knowledge.answer", mode: "SEMI_AUTO", requestId: advice.id, schema, prompt });
  const key = result?.result?.reply;
  if (result?.needsHuman !== false || !choices.includes(key) ||
      !localCallPassed(result.telemetry, advice.id, "knowledge.answer")) return null;
  return { replyText: acknowledgements.get(key), acknowledgement: key, answerTelemetry: result.telemetry, sources: [] };
}

export function containsContact(text) {
  return /(?:https?:|www\.|@|(?:\d[\s.()+-]*){8})/iu.test(text.normalize("NFKC"));
}

// Both review and delivery call this guard. Editing alone, a client-supplied
// snapshot or a workflow approval can never authorize an order response.
export function reviewedAcknowledgement(record) {
  const snapshot = record.sourceSnapshot;
  return adviceRuntimeEnabled() && isPurchase(record) &&
    record.decision === "PENDING_APPROVAL" && record.status === "APPROVED" &&
    Boolean(record.reviewedAt && record.reviewedBy && record.replyText?.trim()) &&
    acknowledgements.has(snapshot.acknowledgement) &&
    localCallPassed(snapshot.answerTelemetry, record.adviceKey, "knowledge.answer") &&
    !requiresRiskReview(record.replyText) && !containsContact(record.replyText);
}

export async function createSuggestion(db, record, { generate = generateJSON } = {}) {
  const kind = suggestionKind(record);
  if (!kind) throw new HttpError(409, deliveryBlock(record) || "Hội thoại này cần người phụ trách kiểm tra trực tiếp.");
  const { advice } = record;
  await currentAdviceConfig(db, advice);
  if (kind === "ACKNOWLEDGEMENT") {
    const result = await suggestAcknowledgement(advice, generate, record.sourceSnapshot.acknowledgement).catch(() => null);
    if (!result) throw new HttpError(503, "AI chưa thể gợi ý lời tiếp nhận. Vui lòng thử lại sau.");
    return result;
  }
  if (await adviceBlocker(db, advice))
    throw new HttpError(409, "Không thể xác minh nội dung gốc.");
  const answer = await draftKnowledgeAnswer(db, {
    pageId: advice.pageId, channel: advice.channel, requestId: advice.id, question: advice.text,
    documentId: advice.route.documentId ?? undefined, mode: "SEMI_AUTO",
  }, { generate });
  if (answer.status !== "SUFFICIENT" || answer.needsHuman || !answer.review.grounded ||
      !localCallPassed(answer.telemetry, advice.id, "knowledge.answer") ||
      !answer.reply?.trim() || answer.reply.length > 2000 || requiresRiskReview(answer.reply))
    throw new HttpError(409, answer.reason || "Chưa đủ căn cứ để gợi ý câu trả lời.");
  return { replyText: answer.reply, answerTelemetry: answer.telemetry, sources: answer.sources };
}
