import { choice, HttpError } from "../lib/errors.js";
import { communityMetadata, applyTriage } from "./triage.js";
import { severePattern } from "./policy.js";
import { safeMessengerClassification } from "./replyAdvice.js";

// Only consume model labels. The caller owns channel, source evidence and review.
export function normalizeClassification({ channel, text }, labels) {
  choice(channel, ["COMMENT", "MESSENGER"], "Kênh");
  if (typeof text !== "string" || !text.trim() || typeof labels?.sensitive !== "boolean")
    throw new HttpError(400, "Thiếu nội dung hoặc nhãn nhạy cảm.");
  const sentiment = choice(labels.sentiment, ["POSITIVE", "NEUTRAL", "NEGATIVE", "CRISIS"], "Cảm xúc");
  const intent = choice(labels.intent, ["INFORMATION", "PURCHASE", "COMPLAINT", "OTHER"], "Ý định");
  const risk = choice(labels.risk, ["LOW", "MEDIUM", "HIGH"], "Rủi ro");
  let normalized = { sentiment, intent, risk, sensitive: labels.sensitive };
  if (channel === "COMMENT") {
    const meta = communityMetadata({ issueType: labels.issueType, urgency: risk });
    normalized = { ...applyTriage(normalized, meta), issueType: meta.issueType };
  }
  if (sentiment === "CRISIS" || severePattern.test(text))
    normalized = { ...normalized, risk: "HIGH", sensitive: true };
  if (intent === "COMPLAINT" && normalized.risk === "LOW") normalized.risk = "MEDIUM";
  if (channel === "MESSENGER") {
    const assessment = { ...normalized, messengerIntent: intent === "INFORMATION" ? intent : "OTHER" };
    return { ...assessment, canLookup: safeMessengerClassification(assessment) };
  }
  const safe = normalized.risk === "LOW" && !normalized.sensitive &&
    ["NEUTRAL", "POSITIVE"].includes(sentiment);
  return { ...normalized, canLookup: safe && intent !== "OTHER" };
}
