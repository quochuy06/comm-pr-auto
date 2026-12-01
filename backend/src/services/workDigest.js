import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { HttpError } from "../lib/errors.js";
import { buildWorkDigest } from "./workDigestSummary.js";

export const workDigestKind = "work-digest";
const digestKey = (pageId, day) => `${workDigestKind}:${pageId}:${day}`;
const vietnamDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });

// Capture only counts. Reply text and crisis evidence stay in their source queues.
export async function captureWorkDigest(db, pageId, now = new Date()) {
  const day = vietnamDay.format(now);
  const dedupeKey = digestKey(pageId, day);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${dedupeKey}))::text`;
    const [counts] = await tx.$queryRaw`
      WITH pending_replies AS (
        SELECT "adviceKey", "escalatedAt" FROM "ReplyDecision"
        WHERE "pageId" = ${pageId} AND status = 'PENDING'
          AND decision IN ('PENDING_APPROVAL', 'NEEDS_HUMAN')
      )
      SELECT
        (SELECT count(*)::int FROM "Alert" WHERE status = 'PENDING_APPROVAL') AS "CRISIS_REVIEW",
        (SELECT count(*)::int FROM "Alert" WHERE status IN ('OPEN', 'APPROVED', 'REJECTED')) AS "CRISIS_OPEN",
        (SELECT count(*)::int FROM pending_replies
          WHERE "adviceKey" IS NOT NULL AND "escalatedAt" IS NOT NULL) AS "REPLY_OVERDUE",
        (SELECT count(*)::int FROM pending_replies WHERE "escalatedAt" IS NULL) AS "REPLY_PENDING",
        (SELECT count(*)::int FROM "Post" WHERE status = 'PENDING_APPROVAL') AS "POST_PENDING",
        (SELECT count(*)::int FROM "KnowledgeVersion" v
          JOIN "KnowledgeDocument" d ON d.id = v."documentId"
          WHERE v.status = 'PENDING_APPROVAL' AND d."pageId" = ${pageId}
            AND d."archivedAt" IS NULL AND d."deletedAt" IS NULL) AS "KNOWLEDGE_PENDING"
    `;
    const snapshot = { day, capturedAt: now.toISOString(), counts };
    const captureId = randomUUID();
    const input = { pageId, captureId, snapshot };
    const artifact = await tx.workflowArtifact.upsert({
      where: { dedupeKey }, create: { kind: workDigestKind, dedupeKey, input }, update: { input },
      select: { id: true },
    });
    return { id: artifact.id, captureId, snapshot };
  });
}

export async function saveWorkDigest(db, pageId, input) {
  if (typeof input?.id !== "string" || typeof input.captureId !== "string" ||
      !input.id || !input.captureId || input.id.length > 128 || input.captureId.length > 128)
    throw new HttpError(400, "Phiên bản bản tin không hợp lệ.");
  const artifact = await db.workflowArtifact.findFirst({
    where: { id: input.id, kind: workDigestKind, input: { path: ["pageId"], equals: pageId } },
    select: { input: true },
  });
  if (!artifact) throw new HttpError(404, "Không tìm thấy bản tin.");
  if (artifact.input.captureId !== input.captureId) return { saved: false };
  const result = buildWorkDigest(artifact.input.snapshot);
  if (!isDeepStrictEqual(input.result, result)) throw new HttpError(400, "Kết quả bản tin không khớp dữ liệu đã tổng hợp.");
  const { count } = await db.workflowArtifact.updateMany({
    where: {
      id: input.id,
      input: { path: ["captureId"], equals: input.captureId },
      OR: [{ status: { not: "COMPLETED" } }, { NOT: { result: { equals: result } } }],
    },
    data: { result, status: "COMPLETED" },
  });
  return { saved: count > 0 };
}

export async function latestWorkDigest(db, pageId) {
  const digest = await db.workflowArtifact.findFirst({
    where: { kind: workDigestKind, status: "COMPLETED", input: { path: ["pageId"], equals: pageId } },
    orderBy: { dedupeKey: "desc" },
    select: { result: true },
  });
  return digest?.result ?? null;
}
