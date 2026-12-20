import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import prisma from "../src/prisma.js";
import { storeChunkEmbedding } from "../src/services/chunkEmbeddings.js";

const source = JSON.parse(readFileSync(new URL("./fixtures/hybrid-ai/HOANG-AI01.json", import.meta.url)));
const unit = [1, ...Array(1023).fill(0)];
test("HOANG-AI01 rejects bad dimensions, zero and non-finite values before storage", async () => {
  for (const vector of [[], unit.slice(1), [...unit, 0], Array(1024).fill(0), [NaN, ...unit.slice(1)], Array(1024),
    Array(1024).fill(Number.MAX_VALUE), Array(1024).fill(Number.MIN_VALUE)])
    await assert.rejects(storeChunkEmbedding(null, { vector }), /1024/);
});

test("HOANG-AI01 stores only current Page chunks, once per model revision", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  const rollback = new Error("discard embedding fixtures");
  await assert.rejects(prisma.$transaction(async db => {
    const { pageId, title, version, excerpt, locator } = source;
    const doc = await db.knowledgeDocument.create({ data: { pageId, title } });
    const create = n => db.knowledgeVersion.create({ data: {
      documentId: doc.id, version: n, body: {}, status: "APPROVED", createdBy: "fixture",
      chunks: { create: { ordinal: 0, text: excerpt, locator } },
    }, include: { chunks: true } });
    const v = await create(version);
    const change = data => db.knowledgeDocument.update({ where: { id: doc.id }, data });
    const chunkId = v.chunks[0].id;
    const vector = process.env.BGE_SAMPLE_FILE
      ? JSON.parse(readFileSync(process.env.BGE_SAMPLE_FILE)).embeddings[0] : unit;
    const save = overrides => storeChunkEmbedding(db, { pageId, chunkId, text: excerpt,
      versionId: v.id, model: "bge-m3", modelRevision: "test-v1", vector, ...overrides });
    assert.equal(await save(), 0);
    await change({ activeVersionId: v.id });
    await db.knowledgeVersion.update({ where: { id: v.id }, data: { status: "DRAFT" } });
    assert.equal(await save(), 0);
    await db.knowledgeVersion.update({ where: { id: v.id }, data: { status: "APPROVED" } });
    assert.equal(await save(), 1);
    assert.equal(await save(), 0);
    const [row] = await db.$queryRaw`SELECT vector_dims(embedding) AS dims,
      embedding <=> ${JSON.stringify(vector)}::vector AS distance
      FROM "KnowledgeChunkEmbedding" WHERE "chunkId" = ${chunkId}`;
    assert.equal(row.dims, 1024);
    assert.ok(Math.abs(row.distance) < 1e-5);
    assert.equal(await save({ text: "stale" }), 0);
    assert.equal(await save({ pageId: "other", modelRevision: "test-v2" }), 0);
    assert.equal(await save({ modelRevision: "test-v2" }), 1);
    for (const patch of [{ archivedAt: new Date() }, { archivedAt: null, deletedAt: new Date() },
      { deletedAt: null, activeVersionId: (await create(version + 1)).id }]) {
      await change(patch);
      assert.equal(await save({ modelRevision: "test-v3" }), 0);
    }
    await db.knowledgeChunk.delete({ where: { id: chunkId } });
    const [count] = await db.$queryRaw`SELECT count(*)::int AS n FROM "KnowledgeChunkEmbedding" WHERE "chunkId" = ${chunkId}`;
    assert.equal(count.n, 0);
    throw rollback;
  }), e => { if (e !== rollback) throw e; return true; });
});
