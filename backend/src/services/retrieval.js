import { HttpError } from "../lib/errors.js";
import { retrievalChunks } from "./knowledgeIndex.js";
import { normalizeKeyword } from "./keywordRules.js";
import { conversationCandidates } from "./conversation.js";

// HOANG-API03: hợp đồng truy xuất/trả lời có nguồn. Nguyên tắc bất biến:
// - CHỈ dùng phiên bản đã kích hoạt (activeVersionId — tức đã duyệt) đúng Page;
//   tài liệu lưu trữ/bản nháp KHÔNG bao giờ được truy xuất.
// - Trả lời là TRÍCH DẪN (extractive) từ nguồn — không bịa; thiếu nguồn thì
//   status INSUFFICIENT và answer = null.
// - Cùng độ khớp khác tài liệu → CONFLICT, trừ khi xác minh được cùng
//   khung giờ hoạt động hằng ngày cho câu hỏi chỉ về giờ mở cửa.
const STOPWORDS = new Set([
  "la", "va", "cua", "cho", "voi", "khi", "gi", "nao", "the", "nay", "do",
  "khong", "ban", "toi", "minh", "chung", "cac", "nhung", "mot", "hai", "ba",
  "o", "trong", "ra", "vao", "den", "tu", "nhu", "de", "bi", "da", "se", "hay",
  "co", "khong", "the", "nao", "gi", "may", "bao", "nhieu", "the", "duoc",
]);
const MAX_SOURCES = 3;
const EXCERPT_LEN = 300;
const MIN_SCORE = 1;

// Only resolve unqualified requests for regular hours. Other questions (e.g.
// a specific holiday or a second topic) still need the full retrieval context.
const HOURS_QUESTION = /^(?:(?:quan )?mo cua (?:(?:tu|luc) )?may gio(?: den may gio)?|gio mo cua(?: cua quan)?(?: la may gio)?)(?: vay ban| a)?$/;
const CLOCK = String.raw`((?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?))`;
const DAILY_HOURS = new RegExp(
  String.raw`^(?:tu )?` + CLOCK + String.raw`\s*(?:[-–—]|den)\s*` + CLOCK +
  String.raw` (?:hang|moi) ngay(?:,? \(?ke ca cuoi tuan va ngay le\)?)?[.,]?$`
);

function minutes(clock) {
  const [hours, minutes] = clock.split(/[:h]/);
  return Number(hours) * 60 + Number(minutes);
}

const OPENING = /\b(?:mo cua|dong cua|gio hoat dong|quan mo|mo tu|tam nghi|nghi le)\b/;
const SPECIAL_DAY = /\b(?:rieng|thu (?:[2-7]|hai|ba|tu|nam|sau|bay)|chu nhat|cn|cuoi tuan|ngay le|ngay \d+|tet)\b/;
const PROMOTION = /\b(?:giam gia|khuyen mai|uu dai|voucher|happy hour)\b/;

function dailyHours(line, labeled) {
  // Normalize for comparison only. The citation always uses the original line,
  // including the bullet or FAQ answer marker.
  const statement = line.replace(/^(?:[-•*] |d(?:ap)?: )/, "")
    .replace(/^da,? ben em mo cua /, "mo cua ")
    .replace(/^ben em mo cua /, "mo cua ")
    .replace(/ (?:anh\/chi )?a[.!]?$/, "");
  if (/\b(?:khong|chang|chua|ngung|cam|chi|tam|dung|het|thoi|khoi|sap|neu|dinh|thu|tru|sai|nghi)\b/.test(statement)) return null;
  const range = statement.replace(/^(?:[a-z]+ (?:ca phe )?)?mo cua:?\s*/, "");
  if (range === statement && (!labeled || SPECIAL_DAY.test(labeled))) return null;
  const match = DAILY_HOURS.exec(range);
  if (!match) return null;
  const opens = minutes(match[1]), closes = minutes(match[2]);
  return opens < closes ? [opens, closes].join("-") : null;
}

function possibleSchedule(line, labeled) {
  // Accent folding makes “cộng đồng của” look like “đóng cửa”, and
  // “hoạt động” next to a weekday is not by itself a closure.
  if (/\bgio hoat dong\b/.test(line)) return true;
  line = line.replace(/\b(?:cong|hoat) dong\b/g, " ");
  if (OPENING.test(line)) return true;
  if (PROMOTION.test(line)) return false;
  if (/^(?:[-•*] )?(?:ngoai tru|tru |ngoai le)/.test(line)) return true;
  const clock = /\d(?:h|:| gio)|24\/7/.test(line);
  if (clock && (labeled || /\bphuc vu\b/.test(line))) return true;
  return SPECIAL_DAY.test(line) && (clock || /\b(?:nghi|dong|mo|thay doi|chi phuc vu)\b/.test(line));
}

function hoursConflict(a, b) {
  return { status: "CONFLICT", answer: null, sources: [a, b], conflicts: [{ a, b }] };
}

// Scan every approved, in-scope chunk before limiting citations. A low vector
// score, or two incompatible lines inside one document, must not hide a conflict.
export function openingHoursEvidence(question, chunks, pageId) {
  const q = normalizeKeyword(question).replace(/[^a-z0-9]+/g, " ").trim();
  if (!HOURS_QUESTION.test(q)) return null;
  const sources = [], uncertain = [];
  let schedule = null;
  for (const { text, similarity, indexed, ...meta } of chunks) {
    let labeled = null;
    for (const raw of text.split(/\r?\n/)) {
      const excerpt = raw.trim();
      const line = normalizeKeyword(excerpt);
      if (!line) continue;
      // A heading or FAQ question may carry the subject of a bare time range.
      const followsLabel = labeled;
      labeled = null;
      if (/\?[*_\s]*$/.test(line) || /^\W*gio (?:mo cua|hoat dong)\W*$/.test(line)) {
        labeled = OPENING.test(line) && !PROMOTION.test(line) ? line : null;
        continue;
      }
      const hours = excerpt.length <= EXCERPT_LEN && dailyHours(line, followsLabel);
      if (!hours) {
        // Separate exceptions and partial/qualified schedules cannot confirm
        // the daily range, even if the two clocks in them happen to match.
        if (uncertain.length < 2 && possibleSchedule(line, followsLabel) && uncertain[0]?.excerpt !== excerpt)
          uncertain.push({ ...meta, pageId, excerpt: excerpt.slice(0, EXCERPT_LEN) });
        continue;
      }
      const source = { ...meta, pageId, excerpt };
      if (schedule && hours !== schedule) return hoursConflict(sources[0], source);
      schedule = hours;
      if (sources.length < MAX_SOURCES && !sources.some(s => s.chunkId === source.chunkId)) sources.push(source);
    }
  }
  if (!schedule) {
    // A requested range cannot be answered by an isolated time or by a
    // different topic that matched generic terms such as “quán” or “giờ”.
    if (!q.includes("den may gio")) return null;
    if (uncertain.length > 1) return hoursConflict(uncertain[0], uncertain[1]);
    return { status: "INSUFFICIENT", answer: null, sources: [], conflicts: [] };
  }
  if (uncertain.length) return hoursConflict(sources[0], uncertain[0]);
  // Prefer a complete sentence to a line that continues with an address.
  sources.sort((a, b) => Number(a.excerpt.endsWith(",")) - Number(b.excerpt.endsWith(",")));
  return { status: "SUFFICIENT", answer: sources[0].excerpt, sources, conflicts: [] };
}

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
export async function retrieveAnswer(db, { question, pageId = "default", documentId, conversation = false } = {}, embed) {
  const q = normalizeKeyword(question).replace(/[^a-z0-9]+/g, " ").trim();
  const words = [...new Set(q.split(" ").filter(w => w.length >= 2 && !STOPWORDS.has(w)))];
  // "đen đá" folds to two Vietnamese stop words ("đến", "đã").
  if (/\bden da\b/.test(q)) words.push("den da");
  if (!words.length)
    throw new HttpError(400, "Câu hỏi không hợp lệ hoặc chỉ chứa từ dừng.");

  const { chunks, retrieval } = await retrievalChunks(db, { pageId, documentId, question }, embed);
  const hours = openingHoursEvidence(question, chunks, pageId);
  if (hours) return { ...hours, retrieval, brandVoice: await getBrandVoice(db, pageId) };

  if (conversation && retrieval.mode === "HYBRID" && !retrieval.reason) {
    const ranked = conversationCandidates(chunks, question, pageId);
    if (ranked) return { retrieval, conversation: true,
      status: ranked.conflict ? "CONFLICT" : ranked.insufficient ? "INSUFFICIENT" : "SUFFICIENT",
      sources: ranked.sources ?? [], conflicts: [], answer: null, brandVoice: await getBrandVoice(db, pageId) };
  }

  const scored = [];
  for (const { text, similarity, indexed, ...source } of chunks) {
    const normalized = normalizeKeyword(text);
    const tokens = new Set(normalized.split(/[^a-z0-9]+/));
    if (/\bden da\b/.test(normalized)) tokens.add("den da");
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
