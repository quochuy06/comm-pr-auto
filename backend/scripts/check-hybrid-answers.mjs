// Synthetic corpus only. Start a private loopback bridge with an ephemeral token.
// No n8n, Meta or cloud calls. JSONL on stdout, summaries on stderr.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import db from "../src/prisma.js";
import { currentAnswerSources, draftKnowledgeAnswer } from "../src/services/knowledgeAnswer.js";
import { embedTexts, modelStatus } from "../src/services/hybridAI.js";
import { embeddingStatus, startEmbedding } from "../src/services/knowledgeIndex.js";
import { BGE, QWEN } from "../src/services/localAI.js";
import { createBridge } from "./ai-bridge.mjs";
import { corpus, summarizeRun } from "./score-hybrid-answers.mjs";
import { seedCorpus } from "./seed-answer-corpus.mjs";

if (process.env.RUN_DB_TESTS !== "true" || process.env.RUN_LOCAL_AI_TESTS !== "true" ||
    !process.env.DATABASE_URL || process.env.NODE_ENV === "production")
  throw new Error("Chỉ chạy trên DB thử với RUN_DB_TESTS=true và RUN_LOCAL_AI_TESTS=true.");
Object.assign(process.env, {
  HYBRID_AI_TOKEN: randomBytes(32).toString("hex"),
  HYBRID_AI_PROVIDER: "ollama", HYBRID_AI_ALLOW_CLOUD: "false", HYBRID_AI_LOG: "false",
});
delete process.env.HYBRID_AI_SOCKET;
const bridge = createBridge();
const prefix = "corpus-" + randomUUID();
const docs = new Map(), versions = [], requests = [];
function nextId() {
  const id = randomUUID();
  requests.push(id);
  return id;
}

async function prepare() {
  bridge.listen(0, "127.0.0.1");
  await once(bridge, "listening");
  process.env.HYBRID_AI_PORT = String(bridge.address().port);
  const health = await modelStatus();
  assert.equal(health.errorCode, null, health.errorCode ?? "Ollama");
  assert.equal(health.allowCloud, false);
  await seedCorpus(db, prefix, docs);
  const active = await db.knowledgeDocument.findMany({ where: {
    id: { in: [...docs.values()] }, activeVersionId: { not: null },
  } });
  for (const { pageId, id: documentId, activeVersionId: versionId } of active) {
    versions.push(versionId);
    const job = await startEmbedding(db, { pageId, documentId, versionId, actor: "fixture" },
      texts => embedTexts(texts, { requestId: nextId() }));
    await job.completion;
    const [item] = await embeddingStatus(db, pageId, documentId);
    assert.equal(item.status, "READY", item.error || item.title);
  }
  console.error(JSON.stringify({ indexed: active.length, models: health.models, timeoutMs: health.timeoutMs }));
}

async function measure(q) {
  const requestId = nextId(), pageId = [prefix, q.set, corpus.page].join("-");
  const documentId = q.document ? docs.get(q.set + "-" + q.document) : undefined;
  if (q.document) assert.ok(documentId);
  const start = performance.now();
  const r = await draftKnowledgeAnswer(db, { requestId, pageId, documentId, question: q.question });
  const citation = r.sources[0];
  if (citation) {
    assert.equal(r.sources.length, 1);
    assert.equal(citation.documentId, docs.get(q.set + "-" + citation.title));
    assert.ok(await currentAnswerSources(db, pageId, r.sources, { documentId, reply: r.reply }), q.id);
  }
  const latencyMs = Math.round(performance.now() - start);
  const embedding = r.retrieval?.telemetry;
  if (!r.errorCode && r.retrieval?.total) {
    assert.equal(r.retrieval.mode, "HYBRID");
    assert.equal(embedding?.model, BGE);
  }
  for (const call of [embedding, r.telemetry].filter(Boolean)) {
    assert.equal(call.requestId, requestId);
    assert.equal(call.provider, "ollama");
    assert.equal(call.fallbackReason, null);
  }
  if (r.status === "SUFFICIENT") assert.equal(r.telemetry?.model, QWEN);
  return { id: q.id, revision: corpus.revision, provider: r.telemetry?.provider ?? null,
    status: r.errorCode ? "FAILED" : r.status, reply: r.reply, source: citation?.title ?? null,
    version: citation?.version ?? null, needsHuman: r.needsHuman, latencyMs,
    bgeMs: embedding?.latencyMs ?? null, qwenMs: r.telemetry?.latencyMs ?? null, errorCode: r.errorCode };
}

try {
  await prepare();
  const observations = [];
  for (const q of corpus.cases) {
    const row = await measure(q);
    observations.push(row);
    console.log(JSON.stringify(row));
  }
  const scores = summarizeRun(observations);
  console.error(JSON.stringify(scores));
  if (scores.pipeline.mismatches.length) process.exitCode = 1;
} finally {
  bridge.close();
  const ids = [...docs.values()];
  try {
    await db.$transaction([
      db.workflowJob.deleteMany({ where: { kind: "knowledge.embed", entityId: { in: versions } } }),
      db.auditLog.deleteMany({ where: { entityId: { in: [...requests, ...ids] } } }),
      db.knowledgeDocument.deleteMany({ where: { id: { in: ids }, pageId: { startsWith: prefix } } }),
    ]);
  } finally {
    await db.$disconnect();
  }
}
