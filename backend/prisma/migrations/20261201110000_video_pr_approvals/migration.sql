ALTER TABLE "VideoAsset"
    ADD COLUMN "approvedSha256" TEXT,
    ADD COLUMN "approvedBy" TEXT,
    ADD COLUMN "approvedAt" TIMESTAMP(3);

ALTER TABLE "VideoSchedule" ADD COLUMN "approvedSha256" TEXT;

ALTER TABLE "PrContent"
    ADD COLUMN "reviewedAt" TIMESTAMP(3),
    ADD COLUMN "approvedVersion" INTEGER;

-- Prior versions of the API only approved immutable PR drafts and recorded
-- the reviewer. Preserve those decisions and derive their time from updatedAt.
UPDATE "PrContent"
SET "approvedVersion" = "version", "reviewedAt" = "updatedAt"
WHERE "status" = 'APPROVED' AND NULLIF(BTRIM("reviewedBy"), '') IS NOT NULL;
