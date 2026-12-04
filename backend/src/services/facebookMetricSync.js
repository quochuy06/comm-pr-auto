import { HttpError } from "../lib/errors.js";
import { createFacebookClient, FacebookError } from "./facebook.js";

export async function metricSyncCandidates(db, pageId, now = new Date()) {
  return db.$queryRaw`
    SELECT s.id FROM "PostSchedule" s
    LEFT JOIN LATERAL (SELECT max(m."capturedAt") AS latest FROM "FacebookMetricSnapshot" m WHERE m."scheduleId" = s.id) m ON true
    WHERE s.target = 'FACEBOOK' AND s.status = 'PUBLISHED' AND s."pageId" = ${pageId} AND s."externalPostId" IS NOT NULL
      AND (m.latest IS NULL OR m.latest < (${new Date(+now - 15 * 60000).toISOString()}::timestamptz AT TIME ZONE 'UTC'))
    ORDER BY m.latest ASC NULLS FIRST, s."publishedAt" ASC, s.id ASC LIMIT 10`;
}

export async function syncFacebookMetrics(db, id, pageId, { clientFactory = createFacebookClient, now = new Date() } = {}) {
  const schedule = await db.postSchedule.findFirst({ where: { id, pageId, target: "FACEBOOK", status: "PUBLISHED", externalPostId: { not: null } } });
  if (!schedule) throw new HttpError(404, "Không có bài đã đăng của Page hiện tại.");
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
  // The advisory lock and freshness check deduplicate overlapping scheduler and UI runs.
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`metrics:${id}`}))::text`;
    const current = await tx.postSchedule.findFirst({ where: { id, pageId, status: "PUBLISHED", externalPostId: schedule.externalPostId } });
    if (!current) return { id, status: "IGNORED" };
    const recent = await tx.facebookMetricSnapshot.findFirst({ where: { scheduleId: id, capturedAt: { gte: new Date(+now - 15 * 60000) } } });
    if (recent) return { id, status: "FRESH" };
    const snapshot = await tx.facebookMetricSnapshot.create({ data: { scheduleId: id, metrics, capturedAt: now } });
    return { id, status: metrics.insightsError ? "PARTIAL" : "SYNCED", capturedAt: snapshot.capturedAt };
  });
}
