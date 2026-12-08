import { HttpError } from "../lib/errors.js";
import { createFacebookClient, FacebookError } from "./facebook.js";

export const facebookMetricFreshnessMs = 15 * 60000;

export async function metricSyncCandidates(db, pageId, now = new Date()) {
  return db.$queryRaw`
    SELECT s.id FROM "PostSchedule" s
    LEFT JOIN LATERAL (SELECT max(m."capturedAt") AS latest FROM "FacebookMetricSnapshot" m WHERE m."scheduleId" = s.id) m ON true
    WHERE s.target = 'FACEBOOK' AND s.status = 'PUBLISHED' AND s."pageId" = ${pageId} AND s."externalPostId" IS NOT NULL AND s."attemptedAt" IS NOT NULL
      AND (m.latest IS NULL OR m.latest < (${new Date(+now - facebookMetricFreshnessMs).toISOString()}::timestamptz AT TIME ZONE 'UTC'))
    ORDER BY m.latest ASC NULLS FIRST, s."publishedAt" ASC, s.id ASC LIMIT 10`;
}

export async function saveFacebookMetricSnapshot(db, schedule, metrics, { freshSince, now }) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`metrics:${schedule.id}`}))::text`;
    const current = await tx.postSchedule.findFirst({ where: { id: schedule.id, pageId: schedule.pageId,
      target: "FACEBOOK", status: "PUBLISHED", externalPostId: schedule.externalPostId, attemptedAt: schedule.attemptedAt } });
    if (!current) return null;
    const recent = await tx.facebookMetricSnapshot.findFirst({ where: { scheduleId: schedule.id, capturedAt: { gte: freshSince } },
      orderBy: { capturedAt: "desc" } });
    if (recent) return { snapshot: recent, created: false };
    const snapshot = await tx.facebookMetricSnapshot.create({ data: { scheduleId: schedule.id, metrics, capturedAt: now ?? new Date() } });
    return { snapshot, created: true };
  });
}

export async function syncFacebookMetrics(db, id, pageId, { clientFactory = createFacebookClient, now } = {}) {
  const startedAt = now ?? new Date();
  const schedule = await db.postSchedule.findFirst({ where: { id, pageId, target: "FACEBOOK", status: "PUBLISHED",
    externalPostId: { not: null }, attemptedAt: { not: null } } });
  if (!schedule) return { id, status: "IGNORED" };
  let metrics;
  try {
    const client = clientFactory();
    if (client.pageId !== pageId) throw new HttpError(409, "Page đã thay đổi.");
    await client.identity();
    metrics = await client.metrics(schedule.externalPostId);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const status = [190, 10, 200].includes(error.metadata?.graphCode) ? "ACCESS_ERROR"
      : error.metadata?.httpStatus === 429 || [4, 17, 32, 613, 80001, 80006].includes(error.metadata?.graphCode) ? "QUOTA" : "SERVICE_ERROR";
    return { id, status, error: error instanceof FacebookError ? error.message : "Chưa đọc được số liệu Facebook." };
  }
  const saved = await saveFacebookMetricSnapshot(db, schedule, metrics, { freshSince: new Date(+startedAt - facebookMetricFreshnessMs), now });
  if (!saved) return { id, status: "IGNORED" };
  if (!saved.created) return { id, status: "FRESH" };
  return { id, status: metrics.insightsError ? "PARTIAL" : "SYNCED", capturedAt: saved.snapshot.capturedAt };
}
