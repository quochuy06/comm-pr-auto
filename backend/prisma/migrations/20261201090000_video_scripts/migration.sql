CREATE TABLE "VideoScript" (
    "jobId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB NOT NULL,
    "review" JSONB,
    "acceptedAt" TIMESTAMP(3),
    "acceptedBy" TEXT,

    CONSTRAINT "VideoScript_pkey" PRIMARY KEY ("jobId")
);

ALTER TABLE "VideoScript" ADD CONSTRAINT "VideoScript_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WorkflowJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
