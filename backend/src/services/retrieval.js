import { HttpError } from "../lib/errors.js";
import { retrievalChunks } from "./knowledgeIndex.js";
import { normalizeKeyword } from "./keywordRules.js";

// HOANG-API03: hợp đồng truy xuất/trả lời có nguồn. Nguyên tắc bất biến:
// - CHỈ dùng phiên bản đã kích hoạt (activeVersionId — tức đã duyệt) đúng Page;
//   tài liệu lưu trữ/bản nháp KHÔNG bao giờ được truy xuất.
// - Trả lời là TRÍCH DẪN (extractive) từ nguồn — không bịa; thiếu nguồn thì
//   status INSUFFICIENT và answer = null.
// - Nhiều nguồn cùng độ khớp khác tài liệu → status CONFLICT (chuyển người
//   duyệt), hệ thống KHÔNG tự chọn nguồn.
const STOPWORDS = new Set([
  "la", "va", "cua", "cho", "voi", "khi", "gi", "nao", "the", "nay", "do",
  "khong", "ban", "toi", "minh", "chung", "cac", "nhung", "mot", "hai", "ba",
  "o", "trong", "ra", "vao", "den", "tu", "nhu", "de", "bi", "da", "se", "hay",
  "co", "khong", "the", "nao", "gi", "may", "bao", "nhieu", "the", "duoc",
]);
const MAX_SOURCES = 3;
const EXCERPT_LEN = 300;
const MIN_SCORE = 1;

function contentWords(normalizedQuestion) {
  return [...new Set(normalizedQuestion.split(" ").filter((w) => w.length >= 3 && !STOPWORDS.has(w)))];
}

function scoreChunk(text, words) {
  const normalized = normalizeKeyword(text);
  let score = 0;
  for (const w of words) if (normalized.includes(w)) score++;
  return score;
}

function excerptFor(text, words) {
  const normalized = normalizeKeyword(text);
  let at = -1;
  for (const w of words) {
    at = normalized.indexOf(w);
    if (at >= 0) break;
  }
  const raw = String(text);
  const start = Math.max(0, Math.min(at < 0 ? 0 : at - 60, Math.max(0, raw.length - EXCERPT_LEN)));
  return raw.slice(start, start + EXCERPT_LEN).trim();
}

// Pick a passage only from a version already verified against the source post.
export function citedExcerpt(chunks, article) {
  const words = contentWords(normalizeKeyword(article)).slice(0, 80);
  let best = null;
  let score = 0;
  for (const chunk of chunks) {
    const relevance = scoreChunk(chunk.text, words);
    if (relevance > score) {
      score = relevance;
      best = chunk;
    }
  }
  return best ? excerptFor(best.text, words) : null;
}

export async function getBrandVoice(db, pageId = "default") {
  const voice = await db.brandVoice.findUnique({ where: { id: "default" } });
  return voice || { id: "default", pageId, tone: "thân thiện, lịch sự", style: null, forbidden: null, version: 1 };
}

export async function updateBrandVoice(db, { tone, style, forbidden, version }, { pageId = "default" } = {}) {
  const next = {
    tone: typeof tone === "string" && tone.trim() ? tone.trim().slice(0, 200) : undefined,
    style: typeof style === "string" ? style.trim().slice(0, 2000) || null : undefined,
    forbidden: typeof forbidden === "string" ? forbidden.trim().slice(0, 2000) || null : undefined,
  };
  return db.$transaction(async (tx) => {
    const current = await tx.brandVoice.findUnique({ where: { id: "default" } });
    if (!current) {
      if (version !== undefined && version !== 1)
        throw new HttpError(409, "Phiên bản giọng thương hiệu đã thay đổi.");
      return tx.brandVoice.create({ data: { id: "default", pageId, ...next, tone: next.tone || "thân thiện, lịch sự" } });
    }
    if (version !== undefined && version !== current.version)
      throw new HttpError(409, "Phiên bản giọng thương hiệu đã thay đổi; đọc lại trước khi lưu.");
    return tx.brandVoice.update({ where: { id: "default" }, data: { ...next, version: current.version + 1 } });
  });
}

// Truy xuất + kiểm tra nguồn cho một câu hỏi. KHÔNG gửi đi đâu cả — luồng soạn
// thảo/gửi thuộc HOANG-WF05/PHUC-WF05/06.
export async function retrieveAnswer(db, { question, pageId = "default", documentId } = {}, embed) {
  const q = normalizeKeyword(question).replace(/[^a-z0-9]+/g, " ").trim();
  const words = [...new Set(q.split(" ").filter(w => w.length >= 2 && !STOPWORDS.has(w)))];
  if (!words.length)
    throw new HttpError(400, "Câu hỏi không hợp lệ hoặc chỉ chứa từ dừng.");

  const { chunks, retrieval } = await retrievalChunks(db, { pageId, documentId, question }, embed);
  const scored = [];
  for (const { text, similarity, indexed, ...source } of chunks) {
    const tokens = new Set(normalizeKeyword(text).split(/[^a-z0-9]+/));
    const lexical = words.filter(w => tokens.has(w)).length;
    const keywordMatch = lexical >= (words.length >= 3 ? 2 : MIN_SCORE);
    // Weak semantic matches alone do not qualify as evidence.
    if (!keywordMatch && !(similarity >= (lexical ? 0.55 : 0.68))) continue;
    scored.push({
      lexical, keywordMatch, similarity,
      score: lexical / words.length + (similarity ?? 0),
      source: { ...source, pageId, excerpt: excerptFor(text, words) },
    });
  }
  const base = { answer: null, sources: [], conflicts: [], retrieval, brandVoice: await getBrandVoice(db, pageId) };
  if (!scored.length) return { ...base, status: "INSUFFICIENT" };

  // Vector similarity must never hide an existing keyword conflict. A close
  // semantic tie across documents also needs review. Bound the output, even
  // when a common word occurs in many documents.
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const maxLexical = scored.reduce((n, row) => row.keywordMatch ? Math.max(n, row.lexical) : n, 0);
  const strongest = scored.filter(row => row.keywordMatch && row.lexical === maxLexical);
  const contenders = scored.filter(row => best.score - row.score <= 0.04);
  for (const group of [strongest, contenders]) {
    for (const other of group) {
      if (other.source.documentId !== group[0].source.documentId)
        base.conflicts.push({ a: group[0].source, b: other.source });
      if (base.conflicts.length === MAX_SOURCES) break;
    }
    if (base.conflicts.length) break;
  }
  base.sources = scored.slice(0, MAX_SOURCES).map(row => row.source);
  if (base.conflicts.length) return { ...base, status: "CONFLICT" };
  return { ...base, status: "SUFFICIENT", answer: best.source.excerpt };
}
