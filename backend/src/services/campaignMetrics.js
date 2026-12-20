import { knowledgeScope } from "./knowledge.js";

// Anchor each cohort to an actual campaign post. Never attribute a Page-wide
// inbox conversation or an unrelated imported Reel to every campaign.
export async function campaignMetrics(db, campaignId, from, to, pageId = knowledgeScope()) {
  const [pr] = await db.$queryRaw`
    SELECT count(*)::int AS "prTotal",
           count(*) FILTER (WHERE o.status = 'SENT')::int AS "prSent",
           count(*) FILTER (WHERE o.status = 'FAILED')::int AS "prFailed",
           count(*) FILTER (WHERE o.status = 'UNCERTAIN')::int AS "prUncertain"
    FROM "PrOutbox" o JOIN "Post" p ON p.id = o."postId"
    WHERE p."campaignId" = ${campaignId} AND o."pageId" = ${pageId}
      AND o."createdAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND o."createdAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const [replies] = await db.$queryRaw`
    SELECT count(*)::int AS "replyTotal",
           count(*) FILTER (WHERE r."sendStatus" = 'SENT')::int AS "replySent",
           count(*) FILTER (WHERE r."sendStatus" = 'FAILED')::int AS "replyFailed",
           count(*) FILTER (WHERE r."sendStatus" = 'UNCERTAIN')::int AS "replyUncertain"
    FROM "AdviceInbound" a JOIN "Comment" c ON c.id = a."commentId" AND c."pageId" = a."pageId"
    JOIN "Post" p ON p.id = c."postId"
    LEFT JOIN "ReplyDecision" r ON r."adviceKey" = a.id AND r."pageId" = a."pageId" AND r.channel = a.channel
    WHERE p."campaignId" = ${campaignId} AND a."pageId" = ${pageId} AND a.channel = 'COMMENT'
      AND c.source = 'FACEBOOK' AND NOT c."remoteDeleted" AND a."incomingAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND a."incomingAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const [video] = await db.$queryRaw`
    WITH jobs AS (
      SELECT j.id, j."createdAt", j.status FROM "WorkflowJob" j
      JOIN "WorkflowJob" script ON script.id = j."contractSnapshot"->>'scriptJobId' AND script.kind = 'video.script'
      JOIN "Post" p ON p.id = script."entityId"
      WHERE p."campaignId" = ${campaignId} AND j.kind = 'video.generate'
        AND j."contractSnapshot"->>'pageId' = ${pageId} AND script."contractSnapshot"->>'pageId' = ${pageId}
        AND j."contractSnapshot"->>'provider' <> 'mock'
    )
    SELECT * FROM (
      SELECT count(*)::int AS "videoJobs", count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS "videoReady"
      FROM jobs WHERE "createdAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND "createdAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    ) generated CROSS JOIN (
      SELECT count(*)::int AS "videoSchedules",
        count(*) FILTER (WHERE s.status = 'PUBLISHED' AND s."verifiedAt" IS NOT NULL
          AND s."externalVideoId" IS NOT NULL AND s."publishAttemptedAt" IS NOT NULL)::int AS "videoPublished"
      FROM "VideoSchedule" s JOIN jobs ON jobs.id = s."videoJobId"
      WHERE s."pageId" = ${pageId} AND s."scheduledAt" >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND s."scheduledAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    ) publication`;
  return { ...pr, ...video, ...replies,
    replyRate: replies.replyTotal ? Math.round(replies.replySent * 10000 / replies.replyTotal) / 100 : null };
}
