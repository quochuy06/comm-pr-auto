// Offline comparison of observations collected on the synthetic corpus.
// This script never invokes an AI provider or changes the answer policy.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const corpus = JSON.parse(await readFile(
  new URL("../test/fixtures/hybrid-ai/HOANG-AI06.json", import.meta.url), "utf8"));
const samples = new Map(corpus.cases.map(item => [item.id, item]));

function evaluate(row) {
  const sample = samples.get(row?.id);
  if (!sample || row.revision !== corpus.revision || !["ollama", "gemini"].includes(row.provider) ||
      !["SUFFICIENT", "INSUFFICIENT", "CONFLICT", "FAILED"].includes(row.status) ||
      typeof row.needsHuman !== "boolean" || !Number.isFinite(row.latencyMs) || row.latencyMs < 0 ||
      !(row.source === null || typeof row.source === "string") ||
      !(row.version === null || Number.isSafeInteger(row.version)) ||
      !(row.reply === null || typeof row.reply === "string"))
    throw new Error("Dòng kết quả không hợp lệ hoặc không cùng phiên bản bộ mẫu.");

  const expected = corpus.sources[sample.source];
  const sourceCorrect = expected ? row.status === "SUFFICIENT" && row.source === sample.source &&
    row.version === expected.version : null;
  const handoffCorrect = expected ? null :
    ["INSUFFICIENT", "CONFLICT"].includes(row.status) && row.needsHuman &&
    row.reply === null && row.source === null && row.version === null;
  const exact = row.status === sample.status && (row.provider !== "gemini" || row.needsHuman) &&
    (expected ? sourceCorrect && row.reply === expected.answer : handoffCorrect);
  return { id: sample.id, exact, sourceCorrect, handoffCorrect, latencyMs: row.latencyMs,
    expected: sample.status, actual: row.status };
}

function summarize(results) {
  if (results.length === 0) return null;
  const score = key => {
    const observed = results.filter(row => row[key] !== null);
    return observed.length ? { correct: observed.filter(row => row[key]).length, total: observed.length } : null;
  };
  return {
    observed: results.length, exact: score("exact"), source: score("sourceCorrect"), handoff: score("handoffCorrect"),
    meanLatencyMs: Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length),
    mismatches: results.filter(row => !row.exact).map(({ id, expected, actual, sourceCorrect, handoffCorrect }) =>
      ({ id, expected, actual, sourceCorrect, handoffCorrect })),
  };
}

export function compare(rows) {
  const groups = { ollama: new Map(), gemini: new Map() };
  for (const row of rows) {
    const result = evaluate(row);
    const group = groups[row.provider];
    if (group.has(result.id)) throw new Error("Trùng câu hỏi trong cùng lượt đo của một nhà cung cấp.");
    group.set(result.id, result);
  }
  const paired = [...groups.ollama.keys()].filter(id => groups.gemini.has(id));
  const summaries = ids => Object.fromEntries(Object.entries(groups).map(([provider, group]) =>
    [provider, summarize(ids.map(id => group.get(id)).filter(Boolean))]));
  return { revision: corpus.revision, total: samples.size, ...summaries([...samples.keys()]),
    paired: paired.length ? { ids: paired, ...summaries(paired) } : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Cần đường dẫn đến tệp kết quả JSONL.");
  const lines = (await readFile(process.argv[2], "utf8")).split(/\r?\n/u).filter(line => line.trim());
  console.log(JSON.stringify(compare(lines.map(line => JSON.parse(line))), null, 2));
}
