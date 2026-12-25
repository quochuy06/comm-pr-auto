import { isDeepStrictEqual } from "node:util";
import { cafeIntent } from "./cafeIntent.js";
import { cafeTopics } from "./cafeTopics.js";
import { normalizeKeyword } from "./keywordRules.js";
import { menuCategory, menuQuote, resolveMenuPrice } from "./menuPrice.js";
import { requiresRiskReview } from "./policy.js";

// These are suggestions, never a claim about the Page's sales or live stock.
// Each name must match a whole quote from an active, reviewed Page document.
const preferred = ["Cà phê sữa đá", "Trà đào cam sả", "Matcha latte", "Bạc xỉu", "Trà vải", "Tiramisu",
  "Cà phê muối", "Tart trứng", "Brownie sô cô la"];
const priority = name => preferred.includes(name) ? preferred.indexOf(name) : preferred.length;
const money = amount => amount.toLocaleString("vi-VN") + "đ";
const labels = { drink: "đồ uống", coffee: "cà phê", tea: "trà", cake: "bánh", all: "món" };

function multiplePrices(text) {
  // Only one shared price question or explicit price questions for every item.
  const pieces = text.split(/\s*(?:,|&|\+|\?|\s+và\s+|\s+va\s+)\s*/i).filter(Boolean);
  if (pieces.length < 2 || pieces.length > 3) return null;
  const direct = pieces.map(resolveMenuPrice);
  if (!direct.at(-1)) return null;
  const names = direct.map((item, i) => item || resolveMenuPrice(pieces[i] + " bao nhiêu tiền?"));
  return names.every(Boolean) && new Set(names).size === names.length ? names : null;
}

export function cafeQuestion(text) {
  if (typeof text !== "string" || !text.trim() || text.length > 240 || requiresRiskReview(text)) return null;
  const intent = cafeIntent(text);
  if (intent) return intent;
  const topics = cafeTopics(text);
  if (topics) return { kind: "topics", topics };
  const products = multiplePrices(text);
  if (products) return { kind: "prices", products };
  // For a price plus a service, both questions must be explicit. Do not
  // infer a price from a bare item followed by a request for delivery.
  const parts = text.split(/\s*(?:[,?;]+|\s+v[aà]\s+)\s*/i).filter(Boolean);
  if (parts.length === 2) {
    for (const [item, service] of [parts, [...parts].reverse()]) {
      const product = resolveMenuPrice(item);
      const keys = cafeTopics(service);
      if (product && keys && keys.length <= 2) return { kind: "mixed", product, topics: keys };
    }
  }
  return null;
}

function quoteRows(rows, plan) {
  const items = new Map();
  for (const source of rows) {
    const [question, ...lines] = source.excerpt.split(/\r?\n/).map(s => s.trim());
    if (!question.endsWith("?")) continue;
    const name = resolveMenuPrice(question.split("?")[0]);
    if (!name) continue;
    if (plan.kind === "prices" && !plan.products.includes(name)) continue;
    if (plan.kind === "mixed" && plan.product !== name) continue;
    if (plan.category && !matchesCategory(plan.category, { category: menuCategory(name) })) continue;
    const quotes = lines.map(quote => ({ quote, price: menuQuote(name, quote) }))
      .filter(item => item.price !== null).sort((a, b) => a.quote.length - b.quote.length);
    if (!quotes.length) continue;
    // Never pick between competing current prices, even in different documents.
    const { price, quote } = quotes[0];
    if (new Set(quotes.map(item => item.price)).size > 1) return null;
    if (items.has(name)) {
      if (items.get(name).source.quote !== quote) return null;
      continue;
    }
    items.set(name, { name, amount: Number(price.replace(".", "")), category: menuCategory(name),
      source: { ...source, quote } });
  }
  return [...items.values()];
}

function serviceReply(rows, topics) {
  const sources = [];
  for (const topic of topics) {
    const matches = rows.filter(s => s.excerpt.startsWith(topic + "\n") || s.excerpt.startsWith(topic + "\r\n") ||
      s.excerpt.startsWith(topic + " "));
    if (matches.length > 1) return { conflict: true };
    if (!matches.length) return null;
    const source = matches[0];
    const quote = source.excerpt.split(/\r?\n/).slice(1).map(s => s.trim()).find(Boolean);
    if (!quote || quote.endsWith("?") || /https?:\/\//i.test(quote)) return null;
    sources.push({ ...source, quote });
  }
  return { sources, reply: sources.map(s => s.quote).join("\n") };
}

function matchesCategory(category, item) {
  return category === "all" || (category === "drink" ? item.category !== "cake" : category === item.category);
}

function suggestions(items, intent) {
  const { category, limit, exclusive, kind } = intent;
  const eligible = items.filter(item => matchesCategory(category, item))
    .sort((a, b) => a.amount - b.amount || a.name.localeCompare(b.name, "vi"));
  if (!eligible.length) return null;
  const budget = kind === "budget";
  const minimum = eligible[0].amount;
  const available = budget ? eligible.filter(i => exclusive ? i.amount < limit : i.amount <= limit) : eligible;
  if (!available.length || kind === "cheapest") {
    const lowest = eligible.filter(i => i.amount === minimum).slice(0, 3);
    const prefix = budget ? "Dạ, em chưa thấy " + labels[category] + " nào vừa với mức này. Món" : "Dạ, món";
    const reply = prefix + " có giá thấp nhất em tìm được là " +
      lowest.map(i => i.name.toLowerCase()).join(" và ") + " với giá " + money(minimum) + " ạ.";
    return { reply, sources: lowest.map(i => i.source) };
  }
  const picks = available.sort((a, b) => priority(a.name) - priority(b.name)).slice(0, kind === "popular" ? 2 : 3);
  const options = picks.map(i => i.name.toLowerCase() + " " + money(i.amount));
  const last = options.pop();
  const choice = options.length ? options.join(", ") + " hoặc " + last : last;
  const intro = kind === "popular" ? "Dạ, em chưa có số liệu bán chạy của Hiên. Em gợi ý mình thử " :
    budget ? "Dạ, " + (exclusive ? "dưới " : "với ") + money(limit) + ", mình có thể chọn " :
    "Dạ, em gợi ý mình thử ";
  const follow = kind !== "popular" && picks.some(i => i.category === "coffee") && picks.some(i => i.category === "tea")
    ? " Mình thích cà phê hay trà hơn ạ?" : "";
  return { reply: intro + choice + " nhé." + follow, sources: picks.map(i => i.source) };
}

// Carry one constraint across a direct follow-up, only after a confirmed
// automated reply in this conversation. No history is sent to the model.
async function withPreference(db, { requestId, pageId, question }, plan) {
  const preference = plan.kind === "suggest" &&
    /\b(?:thich|sao)\b|^(?:tra|ca phe|cafe|cf|banh|banh ngot|do uong|nuoc)[!.?]*$/.test(normalizeKeyword(question));
  const newLimit = plan.kind === "budget" && plan.category === "all" && /\bsao\b/.test(normalizeKeyword(question));
  if (!requestId || !(preference || newLimit)) return plan;
  const channel = "MESSENGER";
  const current = await db.adviceInbound.findFirst({
    where: { id: requestId, pageId, channel, text: question },
    select: { incomingAt: true, senderId: true, configVersion: true },
  });
  if (!current?.senderId) return plan;
  const { senderId, incomingAt, configVersion } = current;
  const last = await db.adviceInbound.findFirst({
    where: { senderId, pageId, channel, configVersion, incomingAt: { lt: incomingAt, gte: new Date(+incomingAt - 600000) } },
    orderBy: [{ incomingAt: "desc" }, { id: "desc" }],
    select: { text: true, replyDecision: { select: { decision: true, sendStatus: true, updatedAt: true } } },
  });
  const sent = last?.replyDecision;
  if (sent?.decision !== "READY_TO_SEND" || sent.sendStatus !== "SENT" || sent.updatedAt > incomingAt) return plan;
  const prior = cafeIntent(last.text);
  if (!prior) return plan;
  if (preference && prior.kind === "budget") return { ...prior, category: plan.category };
  if (newLimit) return { ...plan, category: prior.category };
  return plan;
}

// Resolve only known question forms. Prices and service details are always read
// from the same scope as the original workflow, including any rule-selected doc.
export async function cafeAnswer(db, { question, pageId, documentId, requestId }) {
  const plan = cafeQuestion(question);
  if (!plan) return null;
  const rows = await db.$queryRaw`
    SELECT v.id, v.version, d.id AS "documentId", d."pageId", d.title,
           c.id AS "chunkId", c.locator, btrim(c.text) AS excerpt
    FROM "KnowledgeDocument" d
    JOIN "KnowledgeVersion" v ON v.id=d."activeVersionId" AND v."documentId"=d.id
    JOIN "KnowledgeChunk" c ON c."versionId"=v.id
    WHERE d."pageId"=${pageId} AND d.id=COALESCE(${documentId ?? null}::text,d.id)
      AND d."archivedAt" IS NULL AND d."deletedAt" IS NULL AND v.status='APPROVED'
      AND d.kind='UPLOAD' AND char_length(btrim(c.text)) BETWEEN 1 AND 300
    ORDER BY d.id, c.ordinal LIMIT 501 FOR SHARE OF d, v, c`;
  if (rows.length > 500) return null;
  if (plan.kind === "topics") return serviceReply(rows, plan.topics);
  const resolved = await withPreference(db, { requestId, pageId, question }, plan);
  const items = quoteRows(rows, resolved);
  if (!items) return null;
  if (plan.kind === "mixed") {
    const item = items.find(i => i.name === plan.product);
    const service = serviceReply(rows, plan.topics);
    if (service?.conflict) return service;
    if (!item || !service) return null;
    return { sources: [item.source, ...service.sources], reply: item.source.quote + "\n" + service.reply };
  }
  if (plan.kind === "prices") {
    const prices = plan.products.map(name => items.find(item => item.name === name));
    if (!prices.every(Boolean)) return null;
    const parts = prices.map(i => i.name.toLowerCase() + " " + money(i.amount));
    const last = parts.pop();
    return { sources: prices.map(item => item.source), reply: "Dạ, " + parts.join(", ") + " và " + last + " ạ." };
  }
  return suggestions(items, resolved);
}

// Rebuild from the original question and live rows, never from text supplied by
// a callback. This also catches a price change between review and delivery.
export async function currentCafeAnswer(db, pageId, sources, { documentId, question, channel, reply, requestId }) {
  if (channel !== "MESSENGER" || !sources.every(s => s?.quote && s.pageId === pageId)) return false;
  const live = await cafeAnswer(db, { question, pageId, documentId, requestId });
  return Boolean(live && !live.conflict && (reply === undefined || live.reply === reply) && isDeepStrictEqual(live.sources, sources));
}
