import { Prisma } from "@prisma/client";
import { HttpError, audit } from "../lib/errors.js";
import { storeChunkEmbedding, validateEmbedding } from "./chunkEmbeddings.js";
import { BGE as embeddingModel } from "./localAI.js";
import { EMBEDDING_REVISION, embedTexts } from "./hybridAI.js";

export { embeddingModel };
const jobKind = "knowledge.embed";
const leaseMs = 120_000;

// Join both directions. An activeVersionId pointing to another document
// (even another document on this Page) must never confer access to it.
const activeVersion = Prisma.sql`
  "KnowledgeVersion" v ON v.id = d."activeVersionId" AND v."documentId" = d.id
  AND v.status = 'APPROVED' AND d."archivedAt" IS NULL AND d."deletedAt" IS NULL`;
const matchingEmbedding = Prisma.sql`
  "KnowledgeChunkEmbedding" e ON e."chunkId" = c.id AND e.model = ${embeddingModel}
  AND e."modelRevision" = ${EMBEDDING_REVISION}
  AND e."inputHash" = encode(sha256(convert_to(normalize(c.text, NFC), 'UTF8')), 'hex')`;

export async function embeddingStatus(db, pageId, documentId) {
  const rows = await db.$queryRaw`
    SELECT d.id AS "documentId", d.title, d.kind, v.id AS "versionId", v.version,
      count(c.id)::int AS total, count(e."chunkId")::int AS indexed,
      j.status AS "jobStatus", j."updatedAt", j.error
    FROM "KnowledgeDocument" d
    LEFT JOIN ${activeVersion}
    LEFT JOIN "KnowledgeChunk" c ON c."versionId" = v.id
    LEFT JOIN ${matchingEmbedding}
    LEFT JOIN LATERAL (
      SELECT status, "updatedAt", error FROM "WorkflowJob"
      WHERE kind = ${jobKind} AND "entityId" = v.id AND mode = ${EMBEDDING_REVISION}
      ORDER BY "createdAt" DESC, id DESC LIMIT 1
    ) j ON true
    WHERE d."pageId" = ${pageId} AND d."deletedAt" IS NULL
      ${documentId ? Prisma.sql`AND d.id = ${documentId}` : Prisma.empty}
    GROUP BY d.id, v.id, j.status, j."updatedAt", j.error
    ORDER BY d."createdAt" DESC, d.id`;
  return rows.map(({ jobStatus, updatedAt, error, ...item }) => {
    if (!item.versionId) return { ...item, status: "INACTIVE", error: null };
    if (!item.total) return { ...item, status: "ERROR", error: "Phiên bản đã duyệt chưa có đoạn văn." };
    if (item.indexed === item.total) return { ...item, status: "READY", error: null };
    if (jobStatus === "RUNNING") {
      if (Date.now() - updatedAt.getTime() < leaseMs)
        return { ...item, status: "PROCESSING", error: null };
      return { ...item, status: "ERROR", error: "Đồng bộ bị gián đoạn. Hãy thử lại." };
    }
    if (jobStatus === "FAILED") return { ...item, status: "ERROR", error };
    return { ...item, status: "PENDING", error: null };
  });
}

const stale = () => new HttpError(409, "Nguồn đã thay đổi hoặc ngừng hoạt động. Hãy tải lại.");
async function indexChunks(db, job, pageId, documentId, embed) {
  const where = { id: job.id, status: "RUNNING" };
  try {
    while (true) {
      const batch = await db.$queryRaw`
        SELECT c.id, c.text FROM "KnowledgeDocument" d
        JOIN ${activeVersion}
        JOIN "KnowledgeChunk" c ON c."versionId" = v.id
        LEFT JOIN ${matchingEmbedding}
        WHERE d.id = ${documentId} AND d."pageId" = ${pageId} AND v.id = ${job.entityId}
          AND e."chunkId" IS NULL ORDER BY c.ordinal LIMIT 4`;
      if (!batch.length) {
        const [item] = await embeddingStatus(db, pageId, documentId);
        if (item?.versionId !== job.entityId || item.status !== "READY") throw stale();
        break;
      }
      // No transaction or database lock while waiting on Ollama.
      const vectors = await embed(batch.map(c => c.text));
      if (vectors.length !== batch.length) throw new TypeError();
      const active = await db.workflowJob.updateMany({ where, data: { updatedAt: new Date() } });
      if (!active.count) return;
      for (const [i, chunk] of batch.entries()) {
        const written = await storeChunkEmbedding(db, {
          pageId, chunkId: chunk.id, versionId: job.entityId, text: chunk.text,
          model: embeddingModel, modelRevision: EMBEDDING_REVISION, vector: vectors[i],
        });
        if (written !== 1) throw stale();
      }
    }
    await db.workflowJob.updateMany({ where, data: { status: "SUCCEEDED" } });
  } catch (err) {
    const error = err instanceof HttpError && err.status === 409 ? stale().message
      : err.code === "LOCAL_TIMEOUT" ? "BGE-M3 quá thời gian chờ. Hãy đồng bộ lại."
      : "Không thể tạo vector. Kiểm tra kết nối và phiên bản BGE-M3 rồi đồng bộ lại.";
    await db.workflowJob.updateMany({ where, data: { status: "FAILED", error } });
  }
}

// Commit the claim before responding with 202. A second request for the same
// version observes the running task. Retries skip each already matched chunk.
export async function startEmbedding(db, { pageId, documentId, versionId, actor }, embed = embedTexts) {
  const { item, job } = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "KnowledgeDocument"
      WHERE id = ${documentId} AND "pageId" = ${pageId} FOR UPDATE`;
    const [item] = await embeddingStatus(tx, pageId, documentId);
    if (!item) throw new HttpError(404, "Không tìm thấy tài liệu.");
    if (!versionId || item.versionId !== versionId || !item.total) throw stale();
    if (["READY", "PROCESSING"].includes(item.status)) return { item };
    const key = { kind: jobKind, mode: EMBEDDING_REVISION, entityId: versionId };
    await tx.workflowJob.updateMany({ where: { ...key, status: "RUNNING" }, data: { status: "CANCELLED" } });
    const job = await tx.workflowJob.create({ data: { ...key, status: "RUNNING" } });
    await audit(tx, actor, "KNOWLEDGE_EMBED", documentId, JSON.stringify({ versionId, jobId: job.id }));
    return { item: { ...item, status: "PROCESSING", error: null }, job };
  });
  const completion = job && indexChunks(db, job, pageId, documentId, embed)
    .catch(() => console.error("Không cập nhật được trạng thái đồng bộ BGE-M3."));
  return { item, completion };
}

// Fetch the text and compute distances together, after embedding the query.
// A change of Page, version, text or archive status during inference is visible
// in this final read. Vectors themselves never leave PostgreSQL.
export async function retrievalChunks(db, { pageId, documentId, question }, embed = embedTexts) {
  const scope = Prisma.sql`
    FROM "KnowledgeDocument" d JOIN ${activeVersion}
    JOIN "KnowledgeChunk" c ON c."versionId" = v.id
    LEFT JOIN ${matchingEmbedding}
    WHERE d."pageId" = ${pageId} ${documentId ? Prisma.sql`AND d.id = ${documentId}` : Prisma.empty}`;
  const [available] = await db.$queryRaw`SELECT 1 ${scope} AND e."chunkId" IS NOT NULL LIMIT 1`;
  let vector, error = null;
  if (available) {
    try {
      const [query] = await embed([question]);
      validateEmbedding(query);
      vector = JSON.stringify(query);
    } catch {
      error = "EMBEDDING_UNAVAILABLE";
    }
  }
  const chunks = await db.$queryRaw`
    SELECT d.id AS "documentId", d.title, v.id AS "versionId", v.version,
      c.id AS "chunkId", c.text, c.locator, e."chunkId" IS NOT NULL AS indexed,
      ${vector ? Prisma.sql`1 - (e.embedding <=> ${vector}::vector(1024))` : Prisma.sql`NULL::float8`} AS similarity
    ${scope} ORDER BY d.id, c.ordinal`;
  const indexed = chunks.filter(c => c.indexed).length;
  const retrieval = {
    mode: vector && indexed ? "HYBRID" : "KEYWORD",
    model: vector && indexed ? embeddingModel : null, indexed, total: chunks.length,
    reason: error ?? (!indexed ? "NO_CURRENT_VECTORS" : indexed < chunks.length ? "PARTIAL_INDEX" : null),
  };
  return { chunks, retrieval };
}
