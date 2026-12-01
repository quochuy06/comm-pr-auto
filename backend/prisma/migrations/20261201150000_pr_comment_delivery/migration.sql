ALTER TABLE "PostSchedule"
  ADD COLUMN "prContentId" TEXT,
  ADD COLUMN "prContentVersion" INTEGER,
  ADD COLUMN "prConfigVersion" INTEGER;

ALTER TABLE "PrOutbox"
  ADD COLUMN "configVersion" INTEGER,
  ADD COLUMN "confirmedBy" TEXT,
  ADD COLUMN "attemptedAt" TIMESTAMP(3),
  DROP CONSTRAINT "PrOutbox_status_check",
  ADD CONSTRAINT "PrOutbox_status_check"
    CHECK ("status" IN ('WAITING_APPROVAL','PENDING','SENDING','SENT','FAILED','UNCERTAIN','CANCELLED'));
