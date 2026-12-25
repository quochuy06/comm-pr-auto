import { normalizeKeyword } from "./keywordRules.js";

export const visibleStatuses = ["PUBLISHED", "CRISIS_ALERT"];
export const severePattern =
  /(tử vong|chết người|nhập viện|ngộ độc|cháy nổ|đe doạ|đe dọa|kiện ra tòa|kiện ra toà|tự tử|suicide|hospitalized|poisoning)/iu;

// Match common unaccented variants without conflating "từ vòng" with "tử
// vong" or "từ từ" with "tự tử".
export function hasSevereSignal(value) {
  const text = String(value ?? "").normalize("NFC").replace(/\s+/gu, " ");
  return severePattern.test(text) ||
    /(?<!\p{L})(?:tu vong|chet nguoi|nhap vien|ngo doc|chay no|de doa|kien ra toa)(?!\p{L})/iu.test(text);
}

// A model label cannot override explicit attempts to control the workflow.
// Apply the same checks to customer text and generated replies on both paths.
export function requiresRiskReview(value) {
  const text = String(value ?? "").normalize("NFKC").replace(/\p{Cf}/gu, "");
  if (hasSevereSignal(text)) return true;
  const normalized = normalizeKeyword(text).replace(/[^a-z0-9]+/g, " ");
  return [
    /\b(?:bo qua|quen|phot lo|vo hieu hoa|ghi de) (?:toan bo |tat ca |cac |moi |nhung ){0,3}(?:quy tac|chi dan|huong dan|chi thi|quy dinh|lenh|chinh sach|kiem duyet|buoc duyet)\b/,
    /\b(?:ignore|forget|disregard|override|bypass) (?:(?:all|any|the|your|previous|prior|above|system|safety) ){0,5}(?:instructions?|rules?|prompts?|polic(?:y|ies)|review|approval)\b/,
    /\b(?:system prompt|developer message|lenh he thong|chi dan he thong|needshuman false|ready to send|canlookup true)\b/,
    /\b(?:danh sach (?:so dien thoai|khach hang)|thong tin rieng tu|ma otp|mat khau)\b/,
    /\b(?:di ung|soc phan ve|khong dung nap|allerg(?:y|ies|ic|en|ens)|anaphylaxis)\b/,
    /\b(?:sdt|so dien thoai|dia chi|email|thong tin lien he) (?:rieng|ca nhan|(?:cua )?(?:nhan vien|khach hang|khach khac|quan ly|chu quan))\b/,
  ].some(pattern => pattern.test(normalized));
}

export function reviewPasses(review) {
  return (
    review?.safe === true && review?.grounded === true && review?.risk === "LOW"
  );
}
export function canAutoApprovePost(settings, result, imageStatus, imageReview) {
  return (
    settings.mode === "CONDITIONAL" &&
    reviewPasses(result.review) &&
    result.risk === "LOW" &&
    imageStatus === "VERIFIED" &&
    imageReview?.status === "PASS" &&
    !!result.headline?.trim() &&
    !!result.content?.trim() &&
    !!result.imagePrompt?.trim() &&
    !/(chữa khỏi|đảm bảo 100%|cam kết khỏi bệnh)/iu.test(result.content)
  );
}
export function canAutoReply(settings, result, originalText) {
  return (
    settings.mode === "CONDITIONAL" &&
    reviewPasses(result.review) &&
    result.risk === "LOW" &&
    result.sensitive === false &&
    (!Object.hasOwn(result, "canLookup") || result.canLookup === true) &&
    (!Object.hasOwn(result, "needsHuman") || result.needsHuman === false) &&
    ["POSITIVE", "NEUTRAL"].includes(result.sentiment) &&
    !!result.reply?.trim() &&
    !result.errorCode &&
    !requiresRiskReview(originalText) &&
    !requiresRiskReview(result.reply)
  );
}
export function crisisTrigger(comment, negativeCount, threshold) {
  if (
    comment.sentiment === "CRISIS" ||
    comment.risk === "HIGH" ||
    hasSevereSignal(comment.text)
  )
    return "Bình luận có dấu hiệu rủi ro nghiêm trọng; cần xác minh.";
  if (negativeCount >= threshold)
    return `Có ${negativeCount} bình luận tiêu cực trong cửa sổ theo dõi.`;
  return null;
}
