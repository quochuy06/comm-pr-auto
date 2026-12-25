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

// Expiry prevents delivery. The reviewer can still prepare a private draft
// without looking up sources under an outdated channel configuration.
export function expiredMessenger(record, now = Date.now()) {
  const received = record.advice?.incomingAt?.getTime?.();
  return record.channel === "MESSENGER" && Number.isFinite(received) && now - received >= 86400000;
}

function privateReview(record) {
  const { advice, sourceSnapshot } = record;
  if (!sameInbound(record) || advice.channel !== "MESSENGER" || advice.stage !== "COMPLETE" ||
      !advice.senderId || advice.senderId === advice.pageId || !advice.remoteId ||
      sourceSnapshot?.requestId !== advice.id || sourceSnapshot.pageId !== advice.pageId ||
      advice.route?.ai?.requestId !== advice.id || (record.ruleId ?? null) !== (advice.route.ruleId ?? null) ||
      sourceSnapshot.sources?.some(source => source?.pageId != null && source.pageId !== record.pageId))
    return false;
  // A historical classifier flag is context for the human, never evidence
  // that the reply is safe to automate. Don't relax the original routing gate.
  if (advice.route.reason)
    return advice.route.reason === record.reason && !advice.answerJobId &&
      ["RISK_REQUIRES_REVIEW", "AI_NOT_PASSED", "KEYWORD_CONFLICT"].includes(record.reason);
  return advice.route.safe === true && Boolean(advice.answerJobId) &&
    ["KNOWLEDGE_CONFLICT", "MISSING_APPROVED_SOURCES", "AI_NOT_PASSED",
      "MODE_REQUIRES_REVIEW", "REVIEWER_REQUESTED_DRAFT"].includes(record.reason);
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
      !["NEEDS_HUMAN", "PENDING_APPROVAL"].includes(record.decision) || !sameInbound(record)) return null;
  if (expiredMessenger(record)) return privateReview(record) ? "REVIEW" : null;
  if (deliveryBlock(record)) return null;
  if (isPurchase(record)) return "ACKNOWLEDGEMENT";
  const { advice, sourceSnapshot } = record;
  if (advice.stage === "COMPLETE" && advice.answerJobId && advice.route?.safe === true &&
      !advice.route.reason && advice.route.ai?.needsHuman === false && advice.text.length <= 1000 &&
      localCallPassed(advice.route.ai.telemetry, advice.id, "community.classify") &&
      sourceSnapshot?.requestId === advice.id && sourceSnapshot.pageId === advice.pageId &&
      ["MODE_REQUIRES_REVIEW", "MISSING_APPROVED_SOURCES", "AI_NOT_PASSED", "REVIEWER_REQUESTED_DRAFT"].includes(record.reason))
    return "KNOWLEDGE";
  return privateReview(record) ? "REVIEW" : null;
}

const acknowledgements = new Map([
  ["CHECK", "Dạ, cảm ơn bạn đã nhắn. Bạn chờ một chút để bên mình kiểm tra yêu cầu nhé."],
  ["TIME", "Dạ, bạn muốn nhận món vào lúc nào để bên mình kiểm tra nhé?"],
  ["DELIVERY", "Dạ, mình đã nhận được tin nhắn của bạn. Bạn chờ mình kiểm tra xem có thể giao đến khu vực của bạn không nhé."],
  ["BOOKING", "Dạ, bạn chờ mình kiểm tra tình trạng bàn trống một chút nhé."],
  ["PICKUP", "Dạ, bạn muốn ghé lấy vào lúc nào để bên mình kiểm tra nhé?"],
  ["CLARIFY", "Dạ, bạn cho mình biết thêm một chút về điều bạn muốn hỏi nhé?"],
  ["HELP", "Chào bạn, mình có thể hỗ trợ gì cho bạn ạ?"],
  ["CALL", "Chào bạn, bạn có thể nhắn nội dung cần hỗ trợ tại đây để mình tiện trao đổi nhé."],
  ["FEEDBACK", "Cảm ơn bạn đã chia sẻ. Mình đã ghi nhận phản ánh và xin phép kiểm tra kỹ trước khi trả lời bạn."],
  ["LISTEN", "Mình đã nhận được tin nhắn của bạn. Mình xin phép chuyển thông tin đến người phụ trách để kiểm tra."],
  ["VERIFY", "Dạ, mình cần kiểm tra lại thông tin này để trả lời bạn chính xác hơn. Bạn chờ mình một chút nhé."],
  ["TASTE", "Bạn thích vị đậm, béo hay thanh nhẹ để mình gợi ý món hợp khẩu vị hơn ạ?"],
  ["DRINK", "Dạ, bạn muốn hỏi về giá, thành phần hay cách đặt món này ạ?"],
]);

function purchaseOptions(advice) {
  const input = normalizeKeyword(advice.text);
  const signals = {
    delivery: /\b(?:ship|giao|dia chi)\b/.test(input),
    booking: /\b(?:dat ban|giu ban|dat cho|giu cho)\b/.test(input),
    pickup: /\b(?:mang di|ghe lay|den lay)\b/.test(input),
  };
  const options = ["CHECK", ...Object.entries(signals).filter(([, on]) => on).map(([key]) => key.toUpperCase())];
  if (options.length === 1 && !/\b(?:luc|bay gio|ngay|phut|gio|\d{1,2}h\d*)\b/.test(input)) options.push("TIME");
  return { signals, options };
}

function reviewOptions(advice) {
  const input = normalizeKeyword(advice.text);
  const labels = advice.route.ai.assessment;
  const signals = {
    call: /^(?:cuoc goi .*ket thuc|ban co the goi cho .* trong \d+ ngay toi)/.test(input),
    concern: labels?.risk === "HIGH" || labels?.intent === "COMPLAINT" ||
      ["CRISIS", "NEGATIVE"].includes(labels?.sentiment) || requiresRiskReview(advice.text),
    preferences: /\b(?:ban chay|mua nhieu|pho bien|goi y mon|mon nao|duoc mua)\b/.test(input),
    drink: /\b(?:nau da|ca phe|latte|tra sua|bac xiu)\b/.test(input),
    unknown: labels?.intent === "OTHER" || !labels,
  };
  if (signals.concern) return { signals, options: ["FEEDBACK", "LISTEN"] };
  if (signals.call) return { signals, options: ["CALL", "HELP"] };
  if (labels?.intent === "PURCHASE") return purchaseOptions(advice);
  if (signals.preferences) return { signals, options: ["TASTE", "VERIFY"] };
  if (signals.drink) return { signals, options: ["DRINK", "VERIFY"] };
  return { signals, options: signals.unknown ? ["HELP", "CLARIFY"] : ["VERIFY", "CLARIFY"] };
}

// The model sees only categorical hints and safe candidate texts. Neither
// customer identifiers nor the original sensitive message enter this prompt.
async function suggestAcknowledgement(record, generate, manual) {
  const { advice, sourceSnapshot } = record;
  const { signals, options } = manual ? reviewOptions(advice) : purchaseOptions(advice);
  const previous = manual ? sourceSnapshot.reviewDraft : sourceSnapshot.acknowledgement;
  const choices = options.filter(key => options.length === 1 || key !== previous);
  const schema = { type: "object", properties: { reply: { type: "string", enum: choices } },
    required: ["reply"], additionalProperties: false };
  const prompt = [
    "Chọn lời tiếp nhận phù hợp nhất với yêu cầu của khách. Ưu tiên đúng hình thức khách cần. Nếu chưa rõ, chọn CHECK khi có.",
    JSON.stringify({ signals, options: Object.fromEntries(choices.map(key => [key, acknowledgements.get(key)])) }),
    'Trả về JSON duy nhất {"reply":"mã lựa chọn"}.',
  ].join("\n");
  const result = await generate({ task: "knowledge.answer", mode: "SEMI_AUTO", requestId: advice.id, schema, prompt })
    .catch(() => null);
  const key = result?.result?.reply;
  if (result?.needsHuman !== false || !choices.includes(key) ||
      !localCallPassed(result.telemetry, advice.id, "knowledge.answer"))
    throw new HttpError(503, "AI chưa thể gợi ý lời tiếp nhận. Vui lòng thử lại sau.");
  return { replyText: acknowledgements.get(key), ...(manual ? { reviewDraft: key } : { acknowledgement: key }),
    answerTelemetry: result.telemetry, sources: [] };
}

export function containsContact(text) {
  return /(?:https?:|www\.|@|(?:\d[\s.()+-]*){8})/iu.test(text.normalize("NFKC"));
}

// Both review and delivery call this guard. Editing alone, a client-supplied
// snapshot or a workflow approval can never authorize a manual acknowledgement.
export function reviewedAcknowledgement(record) {
  const snapshot = record.sourceSnapshot;
  const validDraft = snapshot?.reviewDraft
    ? !snapshot.acknowledgement && privateReview(record) && !snapshot.sources?.length &&
      reviewOptions(record.advice).options.includes(snapshot.reviewDraft)
    : isPurchase(record) && purchaseOptions(record.advice).options.includes(snapshot.acknowledgement);
  return adviceRuntimeEnabled() && validDraft &&
    record.decision === "PENDING_APPROVAL" && record.status === "APPROVED" &&
    Boolean(record.reviewedAt && record.reviewedBy && record.replyText?.trim()) &&
    localCallPassed(snapshot.answerTelemetry, record.adviceKey, "knowledge.answer") &&
    !requiresRiskReview(record.replyText) && !containsContact(record.replyText);
}

export async function createSuggestion(db, record, { generate = generateJSON } = {}) {
  const kind = suggestionKind(record);
  if (!kind) throw new HttpError(409, deliveryBlock(record) || "Hội thoại này cần người phụ trách kiểm tra trực tiếp.");
  const { advice } = record;
  if (!expiredMessenger(record)) await currentAdviceConfig(db, advice);
  if (kind !== "KNOWLEDGE") return suggestAcknowledgement(record, generate, kind === "REVIEW");
  if (await adviceBlocker(db, advice))
    throw new HttpError(409, "Không thể xác minh nội dung gốc.");
  const answer = await draftKnowledgeAnswer(db, {
    pageId: advice.pageId, channel: advice.channel, requestId: advice.id, question: advice.text,
    documentId: advice.route.documentId ?? undefined, mode: "SEMI_AUTO",
  }, { generate });
  // A lack of evidence can justify asking for clarification, never a factual claim.
  if (!answer.errorCode && ["INSUFFICIENT", "CONFLICT"].includes(answer.status) && privateReview(record))
    return suggestAcknowledgement(record, generate, true);
  if (answer.status !== "SUFFICIENT" || answer.needsHuman || !answer.review.grounded ||
      !localCallPassed(answer.telemetry, advice.id, "knowledge.answer") ||
      !answer.reply?.trim() || answer.reply.length > 2000 || requiresRiskReview(answer.reply))
    throw new HttpError(409, answer.reason || "Chưa đủ căn cứ để gợi ý câu trả lời.");
  return { replyText: answer.reply, answerTelemetry: answer.telemetry, sources: answer.sources };
}
