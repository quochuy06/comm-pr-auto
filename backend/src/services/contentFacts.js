// Conservative evidence matching. Keep negations, amounts, punctuation inside
// numbers, and conditions. A partial match or a paraphrase needs a reviewer.
function canonical(text) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[.!]$/u, "").toLowerCase();
}

const labels = new Set(["giờ mở cửa", "thời gian hoạt động", "thông báo", "thông tin liên hệ", "bảng giá"]);
const limit = 40;

function evidenceIndex(rows) {
  const evidence = new Map();
  for (const { id, version, documentId, chunkId, ordinal, kind, answer, text } of rows) {
    if (!id || !documentId || !chunkId || typeof text !== "string" || !["FAQ", "UPLOAD"].includes(kind)) continue;
    // FAQ questions can describe an unconfirmed offer. Only the answer counts.
    // An upload can start/end in mid-sentence at a chunk boundary. Discard
    // uncertain fragments instead of admitting a statement missing conditions.
    const paragraphs = kind === "FAQ"
      ? (answer && text.endsWith("\n" + answer) ? [answer] : [])
      : text.split(/\r?\n/u).filter((line, i) => (i > 0 || ordinal === 1) && /[.!]$/u.test(line.trim()));
    for (const paragraph of paragraphs) {
      const key = canonical(paragraph);
      if (key && !key.endsWith("?") && !evidence.has(key))
        evidence.set(key, { id, version, documentId, chunkId });
    }
  }
  return evidence;
}

export function checkPostFacts({ headline, content }, rows) {
  const evidence = evidenceIndex(rows);
  const statements = [];
  for (const [field, value] of Object.entries({ headline, content })) {
    if (field === "headline" && labels.has(canonical(value))) continue;
    // First allow a full, multi-sentence FAQ answer. Never take a single
    // sentence out of a qualified answer as independent support.
    const parts = evidence.has(canonical(value)) ? [value] : value.split(/(?<=[.!?])\s+|[\r\n]+/u);
    for (const part of parts) {
      const claim = part.trim();
      if (!claim) continue;
      if (statements.length === limit)
        return { status: "REVIEW_REQUIRED", truncated: true, statements };
      const source = evidence.get(canonical(claim));
      statements.push({ field, claim: claim.slice(0, 240),
        status: source ? "SUPPORTED" : "UNSUPPORTED", source: source ?? null });
    }
  }
  const supported = statements.length > 0 && statements.every(s => s.source);
  return { status: supported ? "SUPPORTED" : "REVIEW_REQUIRED", truncated: false, statements };
}

export function factReview(review, post, rows, sourceError = "") {
  const facts = checkPostFacts(post, rows);
  if (facts.status === "SUPPORTED") return { ...review, facts };
  const examples = facts.statements.filter(s => !s.source).slice(0, 3).map(s =>
    (s.field === "headline" ? "Tiêu đề" : "Nội dung") + " «" + s.claim + "»");
  const reason = [
    sourceError,
    examples.length && "Chưa xác minh được dữ kiện. " + examples.join(" · "),
    facts.truncated && "Bài có quá nhiều câu, cần kiểm tra toàn văn.",
  ].filter(Boolean).join(" ");
  // Preserve safety warnings without appending a contradictory AI verdict.
  const prior = !review.grounded && !review.facts ? review.reason : "";
  const warning = review.facts?.warning ?? (prior || null);
  return { ...review, facts: { ...facts, warning }, grounded: false,
    reason: [reason, warning].filter(Boolean).join(" ").slice(0, 5000) };
}
