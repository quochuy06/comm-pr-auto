// Shared with the n8n aggregation node. Only aggregate counts leave the backend.
export function summarizeKnowledgeGaps(snapshot) {
  const total = snapshot.rows.reduce((sum, row) => sum + row.count, 0);
  const groups = snapshot.rows.map(row => ({
    ...row,
    share: { numerator: row.count, denominator: total, percent: total ? Math.round(row.count / total * 10000) / 100 : null },
  }));
  const suggestionGroups = new Map();
  for (const row of groups) {
    if (!["MISSING_APPROVED_SOURCES", "KNOWLEDGE_CONFLICT", "KEYWORD_CONFLICT"].includes(row.reason)) continue;
    const key = `${row.channel}:${row.reason}`;
    const previous = suggestionGroups.get(key);
    suggestionGroups.set(key, { channel: row.channel, reason: row.reason, count: row.count + (previous?.count ?? 0) });
  }
  const suggestions = [...suggestionGroups.values()].map(row => ({ ...row, status: "DRAFT",
    question: row.reason === "MISSING_APPROVED_SOURCES" ? "Cần bổ sung thông tin thương hiệu nào cho các câu hỏi chưa có nguồn?" : "Cần làm rõ dữ kiện hoặc luật nào đang mâu thuẫn?",
    answer: null, requiresHuman: true }));
  return { schemaVersion: 1, source: "G2_REPLY_ADVICE", pageId: snapshot.pageId, period: snapshot.period,
    channel: snapshot.channel, capturedAt: snapshot.capturedAt, total, groups, suggestions,
    definitions: "Mẫu gồm inbound G2 nhận trong kỳ [từ, đến), đúng Page/kênh. Mỗi inbound thuộc một nhóm kết quả tại lúc chụp. Luật được ghi bằng ID tại lần định tuyến, kể cả luật đã sửa/xóa. Đề xuất FAQ là nháp cần người bổ sung câu hỏi và nguồn, chưa được kích hoạt. Không xuất nội dung khách, tên hay ID người gửi." };
}
