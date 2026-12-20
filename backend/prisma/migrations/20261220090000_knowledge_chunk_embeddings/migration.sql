BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "KnowledgeChunkEmbedding" (
    "chunkId" TEXT NOT NULL,
    "model" TEXT NOT NULL CHECK (btrim("model") <> ''),
    "modelRevision" TEXT NOT NULL CHECK (btrim("modelRevision") <> ''),
    "inputHash" TEXT NOT NULL CHECK ("inputHash" ~ '^[0-9a-f]{64}$'),
    "embedding" vector(1024) NOT NULL CHECK (vector_norm("embedding") > 0),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("chunkId", "model", "modelRevision"),
    FOREIGN KEY ("chunkId") REFERENCES "KnowledgeChunk"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
COMMIT;
