type Audit = { action: string; actor: string; detail?: string | null };

const actions = new Map(
  Object.entries({
    CAMPAIGN_CREATED: "Đã tạo chiến dịch",
    CAMPAIGN_UPDATED: "Đã cập nhật chiến dịch",
    SETTINGS_UPDATED: "Đã cập nhật cài đặt",
    PROFILE_UPDATED: "Đã cập nhật hồ sơ cá nhân",
    EMAIL_CHANGED: "Đã đổi email đăng nhập",
    PASSWORD_CHANGED: "Đã đổi mật khẩu",
    OTHER_SESSIONS_REVOKED: "Đã đăng xuất các phiên khác",
    AUTOMATION_CHANNEL_UPDATED: "Đã đổi chế độ trả lời",
    FACEBOOK_AUTOMATION_UPDATED: "Đã cập nhật mẫu trả lời tự động",
    PAGE_CONNECTION_ALERT: "Cần kiểm tra kết nối Facebook",
    PAGE_CONNECTION_RECOVERED: "Đã khôi phục kết nối Facebook",
    POST_GENERATE: "Đã yêu cầu soạn bài",
    POST_REGENERATE: "Đã yêu cầu soạn lại bài",
    IMAGE_REVIEW_REQUESTED: "Đã yêu cầu kiểm tra ảnh",
    IMAGE_REGENERATE: "Đã yêu cầu tạo lại ảnh",
    TEXT_READY_IMAGE_QUEUED: "Đã soạn nội dung và xếp hàng tạo ảnh",
    POST_AUTO_APPROVED: "Đã tự động duyệt bài",
    POST_REVIEW_REQUIRED: "Bài viết cần người duyệt",
    POST_APPROVED: "Đã duyệt bài viết",
    POST_REJECTED: "Đã từ chối bài viết",
    POST_SCHEDULED: "Đã đặt lịch đăng bài",
    SCHEDULE_CANCELLED: "Đã hủy lịch đăng bài",
    FACEBOOK_SEND_STARTED: "Bắt đầu đăng bài lên Facebook",
    POST_PUBLISHED: "Đã đăng bài",
    PUBLISHER_TICK: "Đã xử lý lịch đăng",
    COMMENT_CREATED: "Đã thêm bình luận",
    COMMENT_MODERATED: "Đã cập nhật hiển thị bình luận",
    COMMENT_AUTO_REPLIED: "Đã tự động trả lời bình luận",
    COMMENT_REVIEW_REQUIRED: "Bình luận cần người duyệt",
    REPLY_APPROVED: "Đã duyệt phản hồi",
    REPLY_REJECTED: "Đã từ chối phản hồi",
    FACEBOOK_COMMENTS_SYNCED: "Đã đồng bộ bình luận Facebook",
    FACEBOOK_REPLY_APPROVED: "Đã duyệt phản hồi trên Facebook",
    FACEBOOK_REPLY_SENT: "Đã gửi phản hồi trên Facebook",
    FACEBOOK_REPLY_RETRIED: "Đã yêu cầu gửi lại phản hồi trên Facebook",
    FACEBOOK_REPLY_RECONCILED: "Đã xác minh phản hồi trên Facebook",
    FACEBOOK_TEMPLATE_REPLY_QUEUED: "Đã xếp hàng trả lời bình luận theo mẫu",
    MESSENGER_GREETING_SENT: "Đã gửi lời chào qua Messenger",
    REPLY_ADVICE_DECIDED: "Đã đánh giá phản hồi",
    REPLY_ADVICE_DELIVERY: "Đã cập nhật kết quả gửi phản hồi",
    REPLY_ADVICE_ESCALATED: "Đã chuyển phản hồi quá hạn cho người phụ trách",
    "reply_decision.create": "Đã tạo đề xuất phản hồi",
    "reply_decision.suggest": "AI đã gợi ý phản hồi để duyệt",
    "reply_decision.edit": "Đã sửa phản hồi",
    "reply_decision.approve": "Đã duyệt phản hồi",
    "reply_decision.reject": "Đã từ chối phản hồi",
    SEND_RECONCILED: "Đã xác minh kết quả gửi",
    CRISIS_DETECTED: "Phát hiện dấu hiệu khủng hoảng",
    CRISIS_DRAFT_CREATED: "Đã soạn thông cáo chờ duyệt",
    CRISIS_APPROVE: "Đã duyệt thông cáo",
    CRISIS_REJECT: "Đã từ chối thông cáo",
    CRISIS_RESOLVE: "Đã đóng cảnh báo",
    KNOWLEDGE_DRAFT_CREATED: "Đã tạo bản nháp tri thức",
    KNOWLEDGE_INGEST_DRAFT: "Đã trích xuất tài liệu",
    KNOWLEDGE_EDIT: "Đã sửa nguồn tri thức",
    KNOWLEDGE_SUBMIT: "Đã gửi nguồn tri thức để duyệt",
    KNOWLEDGE_REVIEW: "Đã xem xét nguồn tri thức",
    KNOWLEDGE_ARCHIVE: "Đã lưu trữ nguồn tri thức",
    KNOWLEDGE_RESTORE: "Đã khôi phục nguồn tri thức",
    KNOWLEDGE_UPLOAD_DELETED: "Đã xóa tài liệu",
    KNOWLEDGE_EMBED: "Đã yêu cầu lập chỉ mục tài liệu",
    ARTIFACT_READY: "Đã hoàn thành nội dung",
    ARTIFACT_APPROVE: "Đã duyệt nội dung",
    ARTIFACT_REJECT: "Đã từ chối nội dung",
    PLAN_ITEM_GENERATED: "Đã tạo bài từ kế hoạch",
    VARIANT_CREATED: "Đã tạo bản chuyển thể",
    KNOWLEDGE_GAP_REPORT_READY: "Đã tổng hợp các câu hỏi thiếu nguồn",
    REPLY_EFFECTIVENESS_REPORT_READY: "Đã lập báo cáo hiệu quả phản hồi",
    VIDEO_REPORT_READY: "Đã lập báo cáo video",
    REPORT_RECOVERED_FROM_SNAPSHOT: "Đã khôi phục báo cáo từ dữ liệu đã lưu",
    "pr_content.approve": "Đã duyệt nội dung PR",
    "pr_content.edit": "Đã sửa nội dung PR",
    PR_COMMENT_SKIPPED: "Đã bỏ qua bình luận PR",
    PR_COMMENT_QUEUED: "Đã xếp hàng bình luận PR",
    PR_COMMENT_CANCELLED: "Đã hủy bình luận PR",
    PR_COMMENT_CONFIRMED: "Đã xác nhận gửi bình luận PR",
    PR_COMMENT_SEND_STARTED: "Bắt đầu gửi bình luận PR",
    PR_COMMENT_SENT: "Đã gửi bình luận PR",
    PR_COMMENT_FAILED: "Gửi bình luận PR thất bại",
    PR_COMMENT_UNCERTAIN: "Cần kiểm tra bình luận PR trên Facebook",
    VIDEO_SCRIPT_REQUEST: "Đã yêu cầu soạn kịch bản video",
    VIDEO_SCRIPT_EDIT: "Đã sửa kịch bản video",
    VIDEO_SCRIPT_ACCEPT: "Đã chọn kịch bản video",
    "video_asset.approve": "Đã duyệt video",
    "video_schedule.create": "Đã đặt lịch đăng video",
    "video_schedule.cancel": "Đã hủy lịch đăng video",
    "video_schedule.failed": "Đăng video thất bại",
    "video_schedule.uploaded": "Đã tải video lên Facebook",
    "video_schedule.publish_started": "Bắt đầu đăng video",
    "video_schedule.uncertain": "Cần kiểm tra kết quả đăng video",
    "video_schedule.published": "Đã đăng video",
  }),
);

const actors = new Map(
  Object.entries({
    SYSTEM: "Hệ thống",
    AI: "Trợ lý AI",
    AI_POLICY: "Duyệt tự động",
    ADVICE_POLICY: "Trợ lý phản hồi",
    TEMPLATE_POLICY: "Trả lời theo mẫu",
    RECONCILIATION: "Đối soát tự động",
    ADMIN: "Quản trị viên",
    EDITOR: "Biên tập viên",
    REVIEWER: "Người duyệt",
  }),
);

const meanings = new Map(
  Object.entries({
    ADVICE_CONFIG_CHANGED: "Chế độ trả lời đã thay đổi.",
    MESSENGER_WINDOW_CLOSED: "Đã hết hạn trả lời qua Messenger.",
    MISSING_APPROVED_SOURCES: "Chưa đủ nguồn đã duyệt để trả lời.",
    KNOWLEDGE_CONFLICT: "Các nguồn cung cấp thông tin mâu thuẫn.",
    AI_NOT_PASSED: "AI chưa xác minh được nội dung.",
    KEYWORD_CONFLICT: "Các luật từ khóa cho kết quả khác nhau.",
    HUMAN_REVIEW_REQUIRED: "Cần người phụ trách xem xét.",
    KEYWORD_REPLY_REQUIRES_REVIEW: "Cần duyệt câu trả lời theo từ khóa.",
    SOURCE_AND_REVIEW_PASSED: "Nguồn và nội dung đã qua kiểm tra.",
    MODE_REQUIRES_REVIEW: "Cần duyệt trước khi gửi.",
    SOURCE_CHANGED: "Nguồn hoặc luật trả lời đã thay đổi.",
    RISK_REQUIRES_REVIEW: "Cần xem xét dấu hiệu rủi ro.",
    AUTH_REQUIRED: "Cần kết nối lại Facebook.",
    PERMISSION_REQUIRED: "Thiếu quyền truy cập trang hoặc Messenger.",
    UNAVAILABLE: "Facebook tạm thời không phản hồi.",
    WRONG_PAGE: "Tài khoản đang kết nối với trang khác.",
    NOT_CONFIGURED: "Chưa thiết lập kết nối trang.",
    PR_CONFIG_CHANGED: "Cài đặt PR đã thay đổi.",
    PR_CONTENT_CHANGED: "Nội dung PR đã thay đổi.",
    POST: "Bài viết",
    PR: "Bình luận PR",
    REPLY: "Phản hồi",
    ADVICE: "Tư vấn",
    GREETING: "Lời chào",
    COMMENT: "Bình luận",
    MESSENGER: "Messenger",
    FACEBOOK: "Facebook",
    SIMULATOR: "Bảng tin mô phỏng",
    MANUAL: "Thủ công",
    CONDITIONAL: "Tự động có điều kiện",
    AUTO: "Tự động",
    SEMI_AUTO: "Bán tự động",
    OFF: "Đã tắt",
    PENDING_APPROVAL: "Chờ duyệt",
    NEEDS_HUMAN: "Cần người xử lý",
    READY_TO_SEND: "Sẵn sàng gửi",
    PENDING: "Chờ gửi",
    SENT: "Đã gửi",
    FAILED: "Gửi thất bại",
    SKIPPED: "Đã bỏ qua",
    UNCERTAIN: "Cần kiểm tra kết quả gửi",
    SENDING: "Đang gửi",
    planning: "Kế hoạch",
    repurpose: "Bản chuyển thể",
    report: "Báo cáo chiến dịch",
  }),
);

const deliveries = new Map(
  Object.entries({
    SENT: "Đã gửi phản hồi",
    FAILED: "Gửi phản hồi thất bại",
    SKIPPED: "Đã bỏ qua lượt gửi",
    UNCERTAIN: "Cần kiểm tra kết quả gửi phản hồi",
    SENDING: "Đang gửi phản hồi",
  }),
);

// Only use this on system explanations, never on content that a reviewer edits or sends.
export function activityDetail(value?: string | null): string {
  const text = value?.trim();
  if (!text) return "";
  const meaning = meanings.get(text);
  if (meaning) return meaning;
  // Drop a technical fragment as a whole so removing a token cannot invert its meaning.
  if (/^[{[]/.test(text) || /https?:\/\//i.test(text)) return "";
  const technical =
    /[{}[\]_=\\@]|(?<!\d)\/|\/(?!\d)|\d{7,}|\b[a-f0-9]{12,}\b|\b[\da-f]{8}-[\da-f]{4}-|\b(?:HTTP|ID|mã)[: ]+\d|\w\.[a-z]|[a-z]\.\w|\b\w+-\w+-\w+\b/i;
  return text
    .split(/[·;\n]/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        /\p{L}/u.test(part) &&
        !technical.test(part) &&
        !/\b[A-Z]{4,}\b/.test(part),
    )
    .join(" · ");
}

function auditObject(detail: string): Record<string, unknown> {
  try {
    const data = JSON.parse(detail);
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    /* Older audit entries can be plain text. */
  }
  return {};
}

export function formatActivity(a: Audit) {
  const actor = actors.get(a.actor.toUpperCase()) || "Thành viên";
  let title = actions.get(a.action) || "Hoạt động khác";
  let detail = "";
  const raw = a.detail?.trim() || "";
  if (a.action === "REPLY_ADVICE_DELIVERY") {
    title = deliveries.get(raw) || title;
  } else if (a.action === "POST_SCHEDULED") {
    const [when, target] = raw.split(" · ");
    const date = Date.parse(when);
    if (Number.isFinite(date))
      detail = [
        meanings.get(target),
        new Date(date).toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          dateStyle: "short",
          timeStyle: "short",
        }),
      ]
        .filter(Boolean)
        .join(" · ");
  } else if (a.action === "POST_PUBLISHED") {
    if (raw.startsWith("Facebook ")) detail = "Facebook";
    if (raw.startsWith("Feed mô phỏng")) detail = "Bảng tin mô phỏng";
  } else if (a.action === "COMMENT_MODERATED") {
    if (raw === "true") title = "Đã ẩn bình luận";
    if (raw === "false") title = "Đã hiện lại bình luận";
  } else if (a.action === "KNOWLEDGE_REVIEW") {
    const { decision, reason } = auditObject(raw);
    if (decision === "APPROVE") title = "Đã duyệt nguồn tri thức";
    if (decision === "REJECT") title = "Đã từ chối nguồn tri thức";
    if (typeof reason === "string") detail = activityDetail(reason);
  } else if (
    a.action === "AUTOMATION_CHANNEL_UPDATED" ||
    a.action === "SETTINGS_UPDATED"
  ) {
    const { channel, mode } = auditObject(raw);
    detail = [channel, mode]
      .map((key) => typeof key === "string" && meanings.get(key))
      .filter(Boolean)
      .join(" · ");
  } else if (a.action === "reply_decision.create") {
    detail = raw
      .split("/")
      .map((key) => meanings.get(key))
      .filter(Boolean)
      .join(" · ");
  } else if (
    [
      "COMMENT_REVIEW_REQUIRED",
      "COMMENT_AUTO_REPLIED",
      "POST_REVIEW_REQUIRED",
      "POST_AUTO_APPROVED",
      "CRISIS_DETECTED",
      "reply_decision.reject",
    ].includes(a.action)
  ) {
    detail = activityDetail(raw);
  } else if (actions.has(a.action)) {
    // Other audit payloads often contain just an external ID, hash or raw JSON.
    detail = meanings.get(raw) || "";
  }
  return { title, actor, detail };
}
