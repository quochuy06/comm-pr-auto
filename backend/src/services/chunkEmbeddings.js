import { createHash } from "node:crypto";

export function validateEmbedding(vector) {
  if (!Array.isArray(vector) || vector.length !== 1024 ||
      !Array.from(vector).every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n))) ||
      !vector.some(n => Math.fround(n) !== 0)) {
    throw new TypeError("Cần vector BGE-M3 hợp lệ có 1024 chiều.");
  }
}

// Call after inference. Match the exact model input to the still-active chunk
// in the same statement, so a late answer cannot replace a newer embedding.
export async function storeChunkEmbedding(db, { pageId, chunkId, versionId, text, model, modelRevision, vector }) {
  validateEmbedding(vector);
  const hash = createHash("sha256").update(text.normalize("NFC")).digest("hex");
  return db.$executeRaw`
    INSERT INTO "KnowledgeChunkEmbedding" ("chunkId", model, "modelRevision", "inputHash", embedding)
    SELECT c.id, ${model}, ${modelRevision}, ${hash}, ${JSON.stringify(vector)}::vector(1024)
    FROM "KnowledgeChunk" c
    JOIN "KnowledgeVersion" v ON v.id = c."versionId"
    JOIN "KnowledgeDocument" d ON d.id = v."documentId" AND d."activeVersionId" = v.id
    WHERE d."pageId" = ${pageId} AND d."archivedAt" IS NULL AND d."deletedAt" IS NULL
      AND v.status = 'APPROVED' AND v.id = ${versionId} AND c.id = ${chunkId} AND c.text = ${text}
    FOR SHARE OF d, v, c
    ON CONFLICT ("chunkId", model, "modelRevision") DO UPDATE SET
      embedding = EXCLUDED.embedding, "inputHash" = EXCLUDED."inputHash", "updatedAt" = now()
    WHERE "KnowledgeChunkEmbedding"."inputHash" <> EXCLUDED."inputHash"`;
}
