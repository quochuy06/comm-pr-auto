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
  ["REVIEWER_REQUESTED_DRAFT", "AI đã soạn theo nguồn được duyệt."],
  ["SOURCE_CHANGED", "Nguồn hoặc luật đã thay đổi, bị thu hồi hoặc không còn khớp với phản hồi."],
  ["RISK_REQUIRES_REVIEW", "Nội dung có dấu hiệu rủi ro, cần người phụ trách xử lý."],
]);

export function snapshotMismatch(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  return (snapshot?.pageId != null && snapshot.pageId !== d.pageId) ||
    (d.adviceKey && snapshot?.requestId != null && snapshot.requestId !== d.adviceKey) ||
    snapshot?.sources?.some(s => s.pageId != null && s.pageId !== d.pageId);
}

// The server may offer a draft even after Messenger delivery has expired.
export function canRequestSuggestion(d: ReplyDecision) {
  return Boolean(d.adviceKey && d.suggestionKind && d.status === "PENDING" &&
    (d.decision === "NEEDS_HUMAN" || d.decision === "PENDING_APPROVAL") &&
    !d.attemptedAt && !d.sendStatus && !snapshotMismatch(d));
}

export function isCallNotice(d: ReplyDecision) {
  return d.channel === "MESSENGER" &&
    /^(?:Cuộc gọi(?: video)? đã kết thúc|Bạn có thể gọi cho .+ trong 7 ngày tới)\.?$/iu.test(d.inboundText.trim());
}

function manualReviewNote(d: ReplyDecision) {
  const labels = d.sourceSnapshot?.classification;
  if (isCallNotice(d))
    return "Đây có thể là thông báo cuộc gọi. Chỉ trả lời nếu khách cần hỗ trợ.";
  if (labels?.intent === "COMPLAINT" || labels?.risk === "HIGH" || labels?.sentiment === "CRISIS")
    return "Có dấu hiệu khiếu nại. Hãy kiểm tra tình huống và chỉ gửi lời tiếp nhận sau khi bạn đã duyệt.";
  if (labels?.sensitive || labels?.risk === "MEDIUM")
    return "Nội dung có thể nhạy cảm. Hãy kiểm tra bản nháp và bỏ thông tin riêng tư trước khi gửi.";
  if (d.reason === "KNOWLEDGE_CONFLICT")
    return "Các nguồn chưa thống nhất. Hãy xác minh thông tin trước khi trả lời khách.";
  if (d.reason === "MISSING_APPROVED_SOURCES" || d.suggestionKind === "KNOWLEDGE")
    return "Chưa đủ nguồn đã duyệt. Hãy kiểm tra thông tin hoặc hỏi thêm khách.";
  return "AI có thể gợi ý lời tiếp nhận hoặc câu hỏi làm rõ để bạn duyệt.";
}

// The final write records the API result. It cannot prove that the customer
// received or opened a message. An uncertain attempt may be updated much later.
export function messengerTiming(d: ReplyDecision) {
  if (d.channel !== "MESSENGER" || !d.adviceKey || !d.advice || snapshotMismatch(d)) return null;
  const incoming = Date.parse(d.advice.incomingAt);
  const received = Date.parse(d.advice.createdAt);
  const result = Date.parse(d.updatedAt ?? "");
  const attempt = Date.parse(d.attemptedAt ?? "");
  if (!(received >= incoming)) return null;
  const snapshot = d.sourceSnapshot;
  const classify = snapshot?.classificationTelemetry;
  const answer = snapshot?.answerTelemetry;
  const aiMs = snapshot?.requestId === d.adviceKey && snapshot.pageId === d.pageId &&
    classify?.requestId === d.adviceKey && classify.task === "community.classify" &&
    answer?.requestId === d.adviceKey && answer.task === "knowledge.answer" &&
    typeof classify.latencyMs === "number" && classify.latencyMs >= 0 &&
    typeof answer.latencyMs === "number" && answer.latencyMs >= 0
    ? classify.latencyMs + answer.latencyMs : null;
  const final = (d.sendStatus === "SENT" || d.sendStatus === "FAILED") &&
    result >= attempt && attempt >= received;
  return {
    waitMs: received - incoming,
    aiMs: Number.isSafeInteger(aiMs) ? aiMs : null,
    sendMs: final ? result - attempt : null,
    totalMs: final ? result - incoming : null,
  };
}

const safeErrors = new Set([
  "Page đã đổi.",
  "Nội dung thực đơn không khớp nguồn đã duyệt.",
  "Đã gửi lời dẫn nhưng chưa xác nhận được ảnh thực đơn.",
  "Không xác minh được yêu cầu xem thực đơn.",
  "Đã hết thời hạn hoặc nguồn và cấu hình đã thay đổi.",
  "Ảnh hoặc lời dẫn thực đơn không hợp lệ.",
  "Chưa chuẩn bị được ảnh thực đơn.",
  "Tin nhắn không còn được xác minh trong cửa sổ 24 giờ.",
  "Cấu hình hoặc nguồn đã đổi trước khi gửi.",
  "Nội dung menu không khớp nguồn đã duyệt.",
  "Ảnh thực đơn không hợp lệ.",
  "Không nhận được phản hồi đầy đủ từ Facebook.",
  "Phiên bản nguồn, cấu hình hoặc nội dung gốc không còn hợp lệ.",
]);

export function sendIssue(d: ReplyDecision) {
  if (d.channel !== "MESSENGER") return d.sendError || null;
  if (d.sendStatus !== "FAILED" && d.sendStatus !== "UNCERTAIN" && d.sendStatus !== "SKIPPED")
    return null;
  const error = d.sendError ?? "";
  if (safeErrors.has(error)) return error;
  const graph = error.match(/\(HTTP (\d{3})(?:, mã (\d{1,10}))?(?:, mã phụ (\d{1,10}))?\)$/);
  if (graph) {
    const code = graph[2];
    const reason = code === "190" ? "Cần kết nối lại Page." :
      code === "10" || code === "200" ? "Ứng dụng thiếu quyền với Page." :
      code === "100" ? "Meta báo tham số không hợp lệ." : "API Meta báo lỗi.";
    return reason;
  }
  if (d.sendStatus === "FAILED") return "Không gửi được phản hồi. Kiểm tra kết nối và nội dung.";
  return null;
}

// The record holds the approved source, not proof of the attachment format
// used for delivery. Only show a preview for that exact Messenger answer.
const menuImage = /(?:^|\s)(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)$/;

export function replyMenu(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  if (!d.adviceKey || snapshot?.requestId !== d.adviceKey || snapshot.pageId !== d.pageId ||
      snapshotMismatch(d) || !d.replyText || d.status === "REJECTED" ||
      (d.decision !== "PENDING_APPROVAL" && d.decision !== "READY_TO_SEND") ||
      d.channel !== "MESSENGER") return null;

  const request = d.inboundText.toLowerCase().replace(/đ/g, "d").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  if (!/\b(?:menu|thuc don|bang gia)\b/.test(request)) return null;

  const url = d.replyText.match(menuImage)?.[1];
  if (!url || !snapshot.sources?.some(s => s.pageId === d.pageId &&
      s.excerpt?.split(/\r?\n/).some(line => line.trim() === d.replyText))) return null;
  const caption = d.replyText.slice(0, -url.length).trimEnd();
  return /https?:\/\//i.test(caption) ? null : { url, caption };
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
  if (d.deliveryBlock && d.status === "PENDING")
    return { title: "Chưa thể gửi", reason: d.deliveryBlock, blocked: true };
  if (d.status === "PENDING" && (d.decision === "SKIPPED" || d.sendStatus === "SKIPPED"))
    return {
      title: "Đã bỏ qua lượt gửi",
      reason: reason || "Phản hồi này không đủ điều kiện gửi.",
      next: "Không thể gửi từ lượt này. Kiểm tra lại kênh và nội dung gốc.",
      blocked: true,
    };
  if (d.status === "PENDING" && (d.sendStatus || d.attemptedAt))
    return { title: "Đã xử lý gửi", reason: "Xem lịch sử gửi để tránh trả lời trùng.", blocked: true };
  if (d.status === "PENDING" && (d.suggestionKind === "REVIEW" || d.sourceSnapshot?.reviewDraft)) {
    const verified = canRequestSuggestion(d) && d.channel === "MESSENGER" &&
      (d.suggestionKind === "REVIEW" || d.suggestionKind === "KNOWLEDGE") &&
      d.sourceSnapshot?.requestId === d.adviceKey && d.sourceSnapshot?.pageId === d.pageId &&
      d.sourceSnapshot?.reviewDraft;
    return {
      title: "Cần bạn duyệt",
      reason: manualReviewNote(d),
      blocked: !verified || d.decision !== "PENDING_APPROVAL" || !d.replyText?.trim(),
    };
  }
  if (d.adviceKey && code === "RISK_REQUIRES_REVIEW" && !snapshotMismatch(d) &&
      (d.suggestionKind === "ACKNOWLEDGEMENT" || d.sourceSnapshot?.acknowledgement)) {
    if (d.status === "APPROVED")
      return { title: "Đã duyệt thủ công", reason: "Người duyệt đã kiểm tra lời tiếp nhận.", blocked: false };
    return {
      title: "Yêu cầu đặt hàng",
      reason: "Chỉ gửi lời tiếp nhận. Hãy kiểm tra khả năng phục vụ trước khi xác nhận với khách.",
      blocked: !d.sourceSnapshot?.acknowledgement || d.decision !== "PENDING_APPROVAL" || !d.replyText?.trim(),
    };
  }
  if (d.status === "APPROVED")
    return reason ? { title: "Căn cứ khi duyệt", reason, blocked: false } : null;

  // Editing changes the decision to PENDING_APPROVAL but does not restore
  // the missing evidence, sender window or policy checks of an inbound.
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
      ? `Gửi ${d.channel === "COMMENT" ? "bình luận công khai trên Facebook" : "tin nhắn riêng trên Messenger"} sau khi bạn xác nhận.`
      : undefined,
    blocked: false,
  };
}

export function deliveryNotice(d: ReplyDecision) {
  if (d.sendStatus === "SENT") return { message: d.channel === "COMMENT"
    ? "Đã gửi phản hồi công khai trên Facebook." : "Đã gửi tin nhắn qua Messenger." };
  if (d.sendStatus === "UNCERTAIN")
    return { error: "Chưa xác nhận được kết quả. Kiểm tra hội thoại trước khi trả lời để tránh gửi trùng." };
  if (d.sendStatus === "FAILED" || d.sendStatus === "SKIPPED")
    return { error: sendIssue(d) || "Chưa gửi được phản hồi. Hãy xem lại lịch sử gửi." };
  return { message: "Đã duyệt. Bạn có thể theo dõi kết quả gửi trong lịch sử." };
}
