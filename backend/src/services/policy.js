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
    !hasSevereSignal(originalText)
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
