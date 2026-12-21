// Synthetic Page on an isolated migrated test DB only. Never invoke Meta or n8n.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import db from "../src/prisma.js";
import { localConfigured } from "../src/services/hybridAI.js";
import { startEmbedding, embeddingStatus } from "../src/services/knowledgeIndex.js";
import { retrieveAnswer } from "../src/services/retrieval.js";

if (process.env.RUN_DB_TESTS !== "true" || !localConfigured())
  throw new Error("Cần RUN_DB_TESTS=true trên DB thử và kết nối BGE-M3 có xác thực.");
const cases = JSON.parse(await readFile(new URL("../test/fixtures/hybrid-ai/PHUC-AI01-AI02.json", import.meta.url)));
const pageId = "rag-" + randomUUID();
const documents = [], versions = [];

async function seed(title, question, answer) {
  const doc = await db.knowledgeDocument.create({
    data: { pageId, title, versions: { create: {
      version: 1, status: "APPROVED", body: { title, question, answer }, createdBy: "fixture",
      reviewedBy: "fixture", reviewedAt: new Date(),
      chunks: { create: { ordinal: 0, locator: "FAQ", text: question + "\n" + answer } },
    } } }, include: { versions: true },
  });
  const documentId = doc.id, versionId = doc.versions[0].id;
  documents.push(documentId);
  versions.push(versionId);
  await db.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: versionId } });
  const job = await startEmbedding(db, { documentId, versionId, pageId, actor: "fixture" });
  await job.completion;
  const [status] = await embeddingStatus(db, pageId, documentId);
  assert.equal(status.status, "READY", status.error ?? title);
  return documentId;
}

async function check(id, expectedDoc) {
  const sample = cases.find(c => c.id === id);
  const result = await retrieveAnswer(db, { question: sample.text, pageId });
  console.log(JSON.stringify({ id, status: result.status, retrieval: result.retrieval, sources: result.sources }));
  assert.equal(result.retrieval.mode, "HYBRID");
  assert.equal(result.retrieval.reason, null);
  assert.equal(result.status, sample.evidence);
  if (expectedDoc) assert.equal(result.sources[0]?.documentId, expectedDoc);
  else assert.equal(result.answer, null);
}

try {
  const hours = await seed("Giờ mở cửa", "Giờ mở cửa của Hiên vào thứ Bảy?", "Hiên mở cửa từ 7h đến 21h mỗi ngày.");
  const parking = await seed("Gửi xe", "Gửi xe tại quán có mất tiền không?", "Quán giữ xe miễn phí.");
  await check("C01", hours);
  await check("C06", hours);
  await check("M01", parking);
  await check("C05");
  await seed("Lịch lễ A", "Dịp lễ này quán mở tới mấy giờ?", "Dịp lễ mở tới 18h.");
  await seed("Lịch lễ B", "Dịp lễ này quán mở tới mấy giờ?", "Dịp lễ mở tới 20h.");
  await check("M05");
} finally {
  await db.workflowJob.deleteMany({ where: { kind: "knowledge.embed", entityId: { in: versions } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: documents } } });
  await db.knowledgeDocument.deleteMany({ where: { pageId, id: { in: documents } } });
  await db.$disconnect();
}
