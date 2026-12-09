BEGIN;
ALTER TABLE "VideoSchedule"
    ADD COLUMN "pageId" TEXT,
    ADD COLUMN "caption" TEXT,
    ADD COLUMN "externalVideoId" TEXT,
    ADD COLUMN "externalPostId" TEXT,
    ADD COLUMN "permalink" TEXT,
    ADD COLUMN "publishAttemptedAt" TIMESTAMP(3),
    ADD COLUMN "nextCheckAt" TIMESTAMP(3),
    ADD COLUMN "publishedAt" TIMESTAMP(3),
    ADD COLUMN "verifiedAt" TIMESTAMP(3);

-- Preserve old rows, including their approval hash. New consent is needed to bind a Page.
ALTER TABLE "VideoSchedule" DROP CONSTRAINT "VideoSchedule_status_check",
    ADD CONSTRAINT "VideoSchedule_status_check"
    CHECK ("status" IN ('PENDING', 'UPLOADING', 'UPLOADED', 'PUBLISHING', 'PUBLISHED', 'UNCERTAIN', 'FAILED', 'CANCELLED'));

CREATE UNIQUE INDEX "VideoSchedule_externalVideoId_key" ON "VideoSchedule" ("externalVideoId");
CREATE INDEX "VideoSchedule_status_nextCheckAt_idx" ON "VideoSchedule" ("status", "nextCheckAt");
COMMIT;
