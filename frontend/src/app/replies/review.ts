import type { ReplyDecision } from "@/lib/types";

const reasons = new Map([
  ["ADVICE_CONFIG_CHANGED", "Cấu hình kênh đã thay đổi hoặc kênh đã tắt."],
  ["MESSENGER_WINDOW_CLOSED", "Đã hết thời hạn trả lời tin nhắn Messenger."],
  ["MISSING_APPROVED_SOURCES", "Chưa đủ nguồn đã duyệt để trả lời."],
  ["KNOWLEDGE_CONFLICT", "Các nguồn mâu thuẫn. Cần xác minh thông tin trước khi trả lời."],
  ["AI_NOT_PASSED", "AI chưa phân loại được nội dung hoặc chưa xác minh được câu trả lời."],
  ["KEYWORD_CONFLICT", "Nhiều luật từ khóa cùng khớp và cho kết quả khác nhau."],
  ["HUMAN_REVIEW_REQUIRED", "Nội dung cần người phụ trách xem xét trực tiếp."],
  ["KEYWORD_REPLY_REQUIRES_REVIEW", "Câu trả lời theo luật từ khóa cần được duyệt trước khi gửi."],
  ["SOURCE_AND_REVIEW_PASSED", "Nguồn và nội dung đã qua kiểm tra tự động."],
  ["MODE_REQUIRES_REVIEW", "Chế độ bán tự động yêu cầu người duyệt trước khi gửi."],
  ["SOURCE_CHANGED", "Nguồn hoặc luật đã thay đổi, bị thu hồi hoặc không còn khớp với phản hồi."],
  ["RISK_REQUIRES_REVIEW", "Nội dung có dấu hiệu rủi ro, cần người phụ trách xử lý."],
]);

export function snapshotMismatch(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  return (snapshot?.pageId != null && snapshot.pageId !== d.pageId) ||
    (d.adviceKey && snapshot?.requestId != null && snapshot.requestId !== d.adviceKey) ||
    snapshot?.sources?.some(s => s.pageId != null && s.pageId !== d.pageId);
}

// Keep the attachment allowlist in sync with the backend's menuImageUrl.
// Customer text can indicate intent, but can never supply the image URL.
const menuImage = /(?:^|\s)(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)$/;

export function replyMenu(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  if (!d.adviceKey || snapshot?.requestId !== d.adviceKey || snapshot.pageId !== d.pageId ||
      snapshotMismatch(d) || !d.replyText || d.status === "REJECTED" ||
      (d.decision !== "PENDING_APPROVAL" && d.decision !== "READY_TO_SEND") ||
      (d.channel !== "COMMENT" && d.channel !== "MESSENGER")) return null;

  const request = d.inboundText.toLowerCase().replace(/đ/g, "d").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  if (!/\b(?:menu|thuc don|bang gia)\b/.test(request)) return null;

  const url = d.replyText.match(menuImage)?.[1];
  if (!url || !snapshot.sources?.some(s => s.pageId === d.pageId &&
      s.excerpt?.split(/\r?\n/).some(line => line.trim().match(menuImage)?.[1] === url))) return null;
  return { url, caption: d.replyText.slice(0, -url.length).trimEnd() };
}

const failures = new Map([
  ["LOCAL_UNAVAILABLE", "Không kết nối được với Ollama."],
  ["LOCAL_TIMEOUT", "Ollama không trả lời kịp."],
  ["LOCAL_BUSY", "Ollama đang quá tải."],
  ["LOCAL_MODEL_MISSING", "Ollama thiếu mô hình cần dùng."],
  ["LOCAL_UNAUTHORIZED", "Máy chủ không xác thực được với Ollama."],
  ["LOCAL_NOT_CONFIGURED", "Chưa thiết lập kết nối với Ollama."],
  ["LOCAL_INVALID_RESPONSE", "Ollama trả về dữ liệu không hợp lệ."],
  ["LOCAL_INFERENCE_ERROR", "Ollama không xử lý được yêu cầu."],
  ["CLOUD_TIMEOUT", "Gemini không trả lời kịp."],
  ["CLOUD_INVALID_RESPONSE", "Gemini trả về dữ liệu không hợp lệ."],
  ["CLOUD_UNAVAILABLE", "Không gọi được Gemini."],
]);

function aiFailure(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  if (!d.adviceKey || snapshot?.requestId !== d.adviceKey || snapshot.pageId !== d.pageId) return;
  for (const [step, task, call] of [
    ["Phân loại", "community.classify", snapshot.classificationTelemetry],
    ["Soạn phản hồi", "knowledge.answer", snapshot.answerTelemetry],
  ] as const) {
    if (call?.requestId !== d.adviceKey || call.task !== task) continue;
    const error = call.errorCode && failures.get(call.errorCode);
    if (error) return `${step} gặp lỗi. ${error}`;
    if (call.provider === "gemini" && call.fallbackReason)
      return "Hệ thống đã chuyển sang Gemini dự phòng. Người phụ trách cần xác minh lại nội dung.";
  }
}

const blockers = new Set([
  "ADVICE_CONFIG_CHANGED", "MESSENGER_WINDOW_CLOSED", "MISSING_APPROVED_SOURCES",
  "KNOWLEDGE_CONFLICT", "AI_NOT_PASSED", "KEYWORD_CONFLICT", "HUMAN_REVIEW_REQUIRED",
  "SOURCE_CHANGED", "RISK_REQUIRES_REVIEW",
]);

export function explainReview(d: ReplyDecision) {
  const code = d.reason ?? "";
  if (d.status === "REJECTED")
    return { title: "Lý do từ chối", reason: code || "Người duyệt đã từ chối phản hồi.", blocked: false };
  const reason = (code === "AI_NOT_PASSED" && aiFailure(d)) || reasons.get(code) || code;
  if (d.status === "APPROVED")
    return reason ? { title: "Căn cứ khi duyệt", reason, blocked: false } : null;

  // Editing changes the decision to PENDING_APPROVAL but does not restore
  // the missing evidence, sender window or policy checks of an inbound.
  if (d.decision === "SKIPPED" || d.sendStatus === "SKIPPED")
    return {
      title: "Đã bỏ qua lượt gửi",
      reason: reason || "Phản hồi này không đủ điều kiện gửi.",
      next: "Không thể gửi từ lượt này. Kiểm tra lại kênh và nội dung gốc.",
      blocked: true,
    };
  if (d.adviceKey && (d.decision === "NEEDS_HUMAN" || blockers.has(code)))
    return {
      title: "Cần người xử lý · Đã chặn gửi",
      reason: reason || "Hệ thống chưa xác minh được phản hồi.",
      next: "Người phụ trách cần kiểm tra nội dung gốc và xử lý riêng. Sửa bản nháp không gỡ chặn gửi.",
      blocked: true,
    };
  if (!d.replyText?.trim() || d.decision === "NEEDS_HUMAN")
    return {
      title: "Chưa thể duyệt",
      reason: reason || "Chưa có bản trả lời hợp lệ.",
      next: "Người duyệt cần kiểm tra, sửa và lưu nội dung hoặc từ chối phản hồi.",
      blocked: true,
    };
  return {
    title: "Lý do chờ duyệt",
    reason: reason || "Cần người duyệt xác nhận nội dung phản hồi.",
    next: d.adviceKey
      ? `Sau khi duyệt, hệ thống sẽ xếp hàng gửi ${d.channel === "COMMENT" ? "bình luận công khai trên Facebook" : "tin nhắn riêng trên Messenger"}.`
      : undefined,
    blocked: false,
  };
}
