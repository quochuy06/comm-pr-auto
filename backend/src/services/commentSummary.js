import { choice, HttpError } from "../lib/errors.js";
import { knowledgePage, knowledgeScope } from "./knowledge.js";
import { normalizeKeyword } from "./keywordRules.js";
import { hasSevereSignal, requiresRiskReview, visibleStatuses } from "./policy.js";

const sampleSize = 200;
const topics = [
  ["SAFETY", "An toàn", /\b(?:ngo doc|nhap vien|di ung|ve sinh|thuc pham ban)\b/],
  ["PARKING", "Gửi xe", /\b(?:gui xe|do xe|bai xe|giu xe)\b/],
  ["HOURS", "Giờ hoạt động", /\b(?:mo cua|dong cua|gio mo|gio dong)\b/],
  ["DELIVERY", "Giao hàng", /\b(?:giao hang|giao cham|giao tre|phi ship|shipper)\b/],
  ["SERVICE", "Phục vụ", /\b(?:phuc vu|nhan vien|thai do|cho lau|doi lau)\b/],
  ["PRICE", "Giá và ưu đãi", /\b(?:gia ca|gia ban|giam gia|uu dai|khuyen mai|dat qua|bao nhieu tien)\b/],
  ["PRODUCT", "Đồ ăn và thức uống", /\b(?:do an|do uong|ca phe|tra sua|thuc uong|mon an|banh)\b/],
];
const labels = new Map([
  ["SAFETY", "An toàn"], ["LEGAL", "Pháp lý"], ["COMPLAINT", "Khiếu nại khác"],
  ["COMPLIMENT", "Lời khen khác"], ["INFORMATION", "Hỏi thông tin khác"], ["OTHER", "Chủ đề khác"],
]);

function topicFor(comment) {
  const issue = comment.analysisMeta?.issueType;
  if (hasSevereSignal(comment.text)) return ["SAFETY", labels.get("SAFETY")];
  if (issue === "LEGAL" || issue === "SAFETY") return [issue, labels.get(issue)];
  const text = normalizeKeyword(comment.text).replace(/[^a-z0-9]+/g, " ");
  const match = topics.find(([, , pattern]) => pattern.test(text));
  if (match) return match;
  const code = labels.has(issue) ? issue : "OTHER";
  return [code, labels.get(code)];
}

function evidence({ id, postId, text, sensitive, sentiment, risk, createdAt }) {
  // Preserve a literal prefix, or give the reviewer only a reference for
  // sensitive text. Never include the author or the model's draft reply.
  const hidden = sensitive || risk === "HIGH" || sentiment === "CRISIS" || requiresRiskReview(text) || /@|https?:\/\/|(?:\d[\s.()+-]*){8}/i.test(text);
  const excerpt = hidden ? null : Array.from(text).slice(0, 160).join("");
  return { id, postId, sentiment, risk, createdAt, excerpt, truncated: !hidden && excerpt.length < text.length };
}

// One current, analyzed comment contributes to exactly one group. Stable
// newest-first input breaks ties when selecting examples by severity.
export function summarizeComments(rows) {
  const groups = new Map();
  let analyzed = 0, negative = 0, crisis = 0, urgent = 0;
  for (const row of rows) {
    if (row.analysisStatus !== "DONE") continue;
    const [code, label] = topicFor(row);
    const group = groups.get(code) ?? { code, label, count: 0, negative: 0, urgent: 0, examples: [] };
    groups.set(code, group);
    const critical = row.sentiment === "CRISIS";
    const adverse = critical || row.sentiment === "NEGATIVE";
    const priority = critical || row.risk === "HIGH" || hasSevereSignal(row.text) ||
      ["SAFETY", "LEGAL"].includes(row.analysisMeta?.issueType);
    analyzed++;
    group.count++;
    if (adverse) { negative++; group.negative++; }
    if (critical) crisis++;
    if (priority) { urgent++; group.urgent++; }
    group.examples.push({ row, rank: Number(priority) * 2 + Number(adverse), adverse });
  }
  const issues = Array.from(groups.values())
    .sort((a, b) => b.urgent - a.urgent || b.negative - a.negative || b.count - a.count)
    .map(({ examples, ...group }) => {
      const selected = examples.sort((a, b) => b.rank - a.rank).slice(0, 3);
      // Keep at least one negative citation even when all three top risks
      // have neutral labels (for example, a legal question).
      if (group.negative && !selected.some(item => item.adverse))
        selected[2] = examples.find(item => item.adverse);
      return { ...group, evidence: selected.map(({ row }) => evidence(row)) };
    });
  const top = issues[0];
  const summary = !rows.length ? "Chưa có bình luận phù hợp." : !top
    ? "Chưa có bình luận phân tích xong."
    : `Có ${negative} phản hồi tiêu cực trong ${analyzed} bình luận đã phân tích. ` +
      `Nhóm nổi bật là “${top.label}” với ${top.count} bình luận, trong đó có ${top.negative} phản hồi tiêu cực.` +
      (urgent ? ` Cần người kiểm tra ${urgent} bình luận có dấu hiệu rủi ro cao.` : "");
  return { summary, total: rows.length, analyzed, negative, crisis, urgent, issues };
}

export async function commentSummary(db, query) {
  const source = choice(query.source, ["FACEBOOK", "SIMULATOR"], "Nguồn bình luận");
  const { postId } = query;
  if (Object.keys(query).some(k => !["source", "pageId", "postId"].includes(k)) ||
      (postId !== undefined && (typeof postId !== "string" || !/^[\w-]{1,100}$/.test(postId))))
    throw new HttpError(400, "Bộ lọc bình luận không hợp lệ.");
  const pageId = source === "FACEBOOK" ? knowledgePage(query) : knowledgeScope(query);
  const facebook = { target: "FACEBOOK", pageId, status: "PUBLISHED", externalPostId: { not: null } };
  const scope = source === "FACEBOOK"
    ? { pageId, externalId: { not: null }, post: { schedule: facebook } }
    : { pageId: null, post: { OR: [{ schedule: null }, { schedule: { target: "SIMULATOR", pageId: null } },
        { schedule: facebook }] } };
  const rows = await db.comment.findMany({
    where: { ...scope, source, postId, remoteDeleted: false, moderated: false,
      post: { ...scope.post, status: { in: visibleStatuses } } },
    select: { id: true, postId: true, text: true, createdAt: true, analysisStatus: true,
      analysisMeta: true, sentiment: true, risk: true, sensitive: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: sampleSize + 1,
  });
  return { source, pageId, postId: postId ?? null, hasMore: rows.length > sampleSize,
    ...summarizeComments(rows.slice(0, sampleSize)) };
}
