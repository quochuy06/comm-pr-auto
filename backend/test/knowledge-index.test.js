import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import db from "../src/prisma.js";
import { chunkText, extractText } from "../src/services/documents.js";
import { embeddingStatus, startEmbedding } from "../src/services/knowledgeIndex.js";

const skip = process.env.RUN_DB_TESTS !== "true";
const unit = [1, ...Array(1023).fill(0)];
const same = async texts => texts.map(() => unit);

function fixture(t, pageId = "index-" + randomUUID()) {
  const ids = [], versions = [], actor = "fixture";
  t.after(async () => {
    await db.workflowJob.deleteMany({ where: { kind: "knowledge.embed", entityId: { in: versions } } });
    await db.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await db.knowledgeDocument.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const add = async (texts, { page = pageId, kind = "FAQ", doc, version = 1, approved = true } = {}) => {
    const { id: documentId } = doc || await db.knowledgeDocument.create({ data: { title: randomUUID(), pageId: page, kind } });
    if (!doc) ids.push(documentId);
    const { id: versionId } = await db.knowledgeVersion.create({ data: {
      documentId, version, body: {}, status: approved ? "APPROVED" : "DRAFT", createdBy: actor,
      reviewedBy: approved ? actor : null, reviewedAt: approved ? new Date() : null,
      chunks: { create: texts.map((text, ordinal) => ({ text, ordinal, locator: kind + ordinal })) },
    } });
    versions.push(versionId);
    if (approved) await db.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: versionId } });
    return { pageId: page, documentId, versionId, actor };
  };
  const status = async a => (await embeddingStatus(db, a.pageId, a.documentId))[0];
  const index = async (a, embed = same) => {
    await (await startEmbedding(db, a, embed)).completion;
    return status(a);
  };
  return { pageId, add, index, status };
}

test("HOANG-AI02 indexes existing approved FAQ/PDF/DOCX/TXT chunks and skips identical NFC inputs", { skip }, async t => {
  const { add, status, index } = fixture(t);
  for (const ext of ["pdf", "docx", "txt"]) {
    const bytes = await readFile(new URL("./fixtures/sample." + ext, import.meta.url));
    const chunks = chunkText(await extractText(bytes, ext), "sample." + ext);
    const source = await add(chunks.map(c => c.text), { kind: "UPLOAD" });
    assert.equal((await status(source)).status, "PENDING");
    assert.equal((await index(source)).indexed, chunks.length);
  }
  const a = await add(["Giờ mở cửa".normalize("NFD")]);
  assert.equal((await index(a)).status, "READY");
  const change = text => db.knowledgeChunk.updateMany({ where: { versionId: a.versionId }, data: { text } });
  await change("Giờ mở cửa");
  assert.equal((await status(a)).status, "READY");
  assert.equal((await startEmbedding(db, a, same)).completion, undefined);
  await change("Nội dung đã đổi");
  assert.equal((await status(a)).indexed, 0);
  assert.equal((await index(a)).indexed, 1);
  assert.equal(await db.knowledgeChunkEmbedding.count({ where: { chunk: { versionId: a.versionId } } }), 1);
  const draft = await add(["Tài liệu chờ duyệt"], { approved: false });
  assert.equal((await status(draft)).status, "INACTIVE");
  await assert.rejects(startEmbedding(db, draft, same), e => e.status === 409);
});

test("HOANG-AI02 single claim, hidden errors, retry only missing chunks and reject late vectors", { skip }, async t => {
  const { add, index, status } = fixture(t);
  const a = await add(["A", "B", "C", "D", "E"]);
  const blocked = Promise.withResolvers();
  const first = await startEmbedding(db, a, async texts => {
    if (texts.includes("E")) throw new Error("private");
    await blocked.promise;
    return same(texts);
  });
  try {
    const concurrent = await startEmbedding(db, a, same);
    assert.equal(concurrent.item.status, "PROCESSING");
    assert.equal(concurrent.completion, undefined);
  } finally {
    blocked.resolve();
    await first.completion;
  }
  const failed = await status(a);
  assert.equal(failed.indexed, 4);
  assert.equal(failed.status, "ERROR");
  assert.doesNotMatch(failed.error, /private/);
  const seen = [];
  const ready = await index(a, texts => { seen.push(...texts); return same(texts); });
  assert.equal(ready.status, "READY");
  assert.deepEqual(seen, ["E"]);
  const b = await add(["Nguồn cũ"]);
  await index(b, async texts => {
    await db.knowledgeDocument.update({ where: { id: b.documentId }, data: { archivedAt: new Date() } });
    return same(texts);
  });
  assert.equal((await status(b)).status, "INACTIVE");
  assert.equal(await db.knowledgeChunkEmbedding.count({ where: { chunk: { versionId: b.versionId } } }), 0);
});
