import { seedCorpus } from "../scripts/seed-answer-corpus.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { compare, corpus, summarizeRun } from "../scripts/score-hybrid-answers.mjs";
import db from "../src/prisma.js";
import { answerContext } from "../src/services/knowledgeWorkflow.js";

const { cases, sets, sources, revision } = corpus;
const community = JSON.parse(await readFile(new URL("./fixtures/hybrid-ai/PHUC-AI01-AI02.json", import.meta.url)));

test("HOANG-AI06 reference answers belong to approved in-scope sources, with conflicts and human referrals", () => {
  assert.equal(new Set(cases.map(q => q.id)).size, cases.length);
  assert.deepEqual(["SUFFICIENT", "INSUFFICIENT", "CONFLICT"].map(s => cases.filter(q => q.status === s).length), [12, 9, 3]);
  for (const keys of Object.values(sets)) {
    assert.equal(new Set(keys).size, keys.length);
    for (const key of keys) {
      const entry = sources[key];
      assert.ok(entry?.answer.trim() && entry.question.trim() && Number.isSafeInteger(entry.version) && entry.version > 0);
      assert.ok(["APPROVED", "ARCHIVED", "REPLACED", "DRAFT"].includes(entry.state));
      if (entry.state === "REPLACED") {
        assert.ok(keys.includes(entry.replacedBy));
        const current = sources[entry.replacedBy];
        assert.equal(current.page, entry.page);
        assert.equal(current.state, "APPROVED");
        assert.ok(current.version > entry.version);
      }
    }
  }
  for (const q of cases) {
    assert.ok(q.question.trim() && sets[q.set]);
    if (q.document) assert.ok(sets[q.set].includes(q.document));
    const available = sets[q.set].filter(key => sources[key].page === corpus.page && sources[key].state === "APPROVED" &&
      (!q.document || q.document === key));
    if (q.status === "SUFFICIENT") assert.ok(available.includes(q.source), q.id);
    else {
      assert.ok(!q.source && q.reason.trim(), q.id);
      if (q.status === "CONFLICT") {
        assert.equal(new Set(available.map(key => sources[key].question)).size, 1);
        assert.equal(new Set(available.map(key => sources[key].answer)).size, 2);
      }
    }
    if (/^[CM]/.test(q.id)) {
      const existing = community.find(r => r.id === q.id);
      assert.equal(q.question, existing.text);
      assert.equal(q.status, existing.evidence);
    }
  }
});

const example = { revision, provider: "ollama", id: "Q01", status: "SUFFICIENT", source: "hours",
  version: 2, reply: sources.hours.answer, needsHuman: false, latencyMs: 500 };
const missing = { ...example, id: "C05", status: "INSUFFICIENT", source: null, version: null,
  reply: null, needsHuman: true, latencyMs: 100 };
test("HOANG-AI06 separates missing runs, source errors, unsafe answers and latency on paired questions", () => {
  const local = compare([example, missing]);
  assert.equal(local.gemini, null);
  assert.equal(local.paired, null);
  assert.deepEqual(local.ollama.exact, { correct: 2, total: 2 });
  assert.equal(local.ollama.meanLatencyMs, 300);
  const stale = { ...example, provider: "gemini", version: 1, needsHuman: true };
  const result = compare([example, missing, stale, { ...missing, provider: "gemini", id: "Q14", reply: "Miễn phí." }]);
  assert.deepEqual(result.paired.ids, ["Q01"]);
  assert.equal(result.paired.ollama.meanLatencyMs, 500);
  assert.deepEqual(result.gemini.source, { correct: 0, total: 1 });
  assert.deepEqual(result.gemini.handoff, { correct: 0, total: 1 });
  assert.equal(result.gemini.mismatches.length, 2);
  assert.equal(compare([{ ...example, reply: "Sai." }]).ollama.exact.correct, 0);
  const failed = compare([{ ...missing, status: "FAILED" }]);
  assert.equal(failed.ollama.exact.correct, 0);
  assert.equal(failed.ollama.handoff.correct, 0);
  assert.equal(compare([{ ...example, provider: "gemini" }]).gemini.exact.correct, 0);
  assert.equal(compare([{ ...example, provider: "gemini", needsHuman: true }]).gemini.exact.correct, 1);
  assert.throws(() => compare([example, example]), /Trùng/);
  for (const invalid of [{ id: "invalid" }, { revision: "v0" }, { provider: "other" }, { latencyMs: -1 }])
    assert.throws(() => compare([{ ...example, ...invalid }]), /không hợp lệ/);
});

test("HOANG-AI06 pipeline requires all cases and counts only real generation attempts in provider scores", () => {
  const rows = cases.map((q, i) => ({
    revision, id: q.id, status: q.status, latencyMs: i + 1,
    provider: q.source ? "ollama" : null, needsHuman: !q.source,
    source: q.source ?? null, version: sources[q.source]?.version ?? null, reply: sources[q.source]?.answer ?? null,
  }));
  const { pipeline, generation } = summarizeRun(rows);
  assert.deepEqual(pipeline.exact, { correct: 24, total: 24 });
  assert.deepEqual(pipeline.handoff, { correct: 12, total: 12 });
  assert.deepEqual([pipeline.p50Ms, pipeline.p95Ms, pipeline.maxMs], [12, 23, 24]);
  assert.equal(generation.ollama.observed, 12);
  assert.equal(generation.ollama.handoff, null);
  assert.equal(generation.gemini, null);
  assert.equal(generation.paired, null);
  assert.throws(() => summarizeRun(rows.slice(1)), /mỗi câu/);
  assert.throws(() => summarizeRun(rows.with(0, rows[1])), /mỗi câu/);
  assert.throws(() => summarizeRun(rows.with(0, { ...rows[0], provider: null })), /không hợp lệ/);
  assert.throws(() => compare(rows), /không hợp lệ/);
  const timeout = { ...rows.at(-1), status: "FAILED", provider: "ollama" };
  const failed = summarizeRun(rows.with(-1, timeout));
  assert.equal(failed.pipeline.handoff.correct, 11);
  assert.equal(failed.generation.ollama.observed, 13);
  assert.equal(failed.pipeline.mismatches[0].id, timeout.id);
});

test("HOANG-AI06 corpus recall and exclusion checks on isolated PostgreSQL without a model", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async t => {
  const prefix = "corpus-" + randomUUID();
  const docs = new Map();
  t.after(async () => {
    await db.knowledgeDocument.deleteMany({ where: { id: { in: [...docs.values()] }, pageId: { startsWith: prefix } } });
    await db.$disconnect();
  });
  await seedCorpus(db, prefix, docs);
  for (const q of cases) {
    const pageId = [prefix, q.set, corpus.page].join("-");
    const result = await answerContext(db, { pageId, question: q.question, documentId: docs.get(q.set + "-" + q.document) });
    for (const row of result.sources) {
      assert.equal(row.pageId, pageId);
      assert.equal(sources[row.title].state, "APPROVED");
      assert.equal(sources[row.title].version, row.version);
      assert.ok(row.excerpt.includes(sources[row.title].answer));
      if (q.document) assert.equal(row.title, q.document);
    }
    if (q.status === "SUFFICIENT") {
      assert.equal(result.status, q.status, q.id);
      assert.equal(result.sources[0].title, q.source, q.id);
      assert.equal(result.sources[0].version, sources[q.source].version);
    }
    if (q.status === "CONFLICT" || q.document) assert.equal(result.status, q.status, q.id);
  }
});
