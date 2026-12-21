import prisma from "../prisma.js";
import { createJob, dispatch } from "./workflows.js";
import { crisisTrigger } from "./policy.js";
import { audit } from "../lib/errors.js";
export async function evaluateCrisis(commentId) {
  const job = await prisma.$transaction(async (db) => {
    // Read current content after taking the post lock, even if another
    // callback or a Facebook edit ran while this transaction was waiting.
    await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext("postId"))::text
      FROM "Comment" WHERE id = ${commentId}`;
    const comment = await db.comment.findUnique({ where: { id: commentId } });
    if (!comment || comment.remoteDeleted) return null;
    const settings = await db.settings.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });
    const now = new Date();
    const recent = await db.comment.findMany({
      where: {
        postId: comment.postId,
        pageId: comment.pageId,
        source: comment.source,
        remoteDeleted: false,
        createdAt: {
          gte: new Date(+now - settings.windowMinutes * 60000),
          lte: now,
        },
        OR: [{ sentiment: { in: ["NEGATIVE", "CRISIS"] } }, { risk: "HIGH" }],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const trigger = crisisTrigger(
      comment,
      recent.length,
      settings.negativeThreshold,
    );
    if (!trigger) return null;
    // An existing simulator alert must not suppress a real Page incident.
    // The first cited comment also scopes legacy alerts without a migration.
    const [existing] = await db.$queryRaw`
      SELECT a.id FROM "Alert" a
      JOIN "Comment" c ON c.id = (a.evidence -> 0 ->> 'id') AND c."postId" = a."postId"
      WHERE a."postId" = ${comment.postId} AND a.status NOT IN ('RESOLVED', 'REJECTED')
        AND c.source = ${comment.source} AND c."pageId" IS NOT DISTINCT FROM ${comment.pageId}
      LIMIT 1`;
    if (existing) return null;
    // A neutral callback can arrive after the negative cluster. Do not cite
    // that unrelated text or prepend an expired comment to the evidence.
    const includeTrigger = crisisTrigger(comment, 0, settings.negativeThreshold) ||
      recent.some(c => c.id === comment.id);
    const evidence = (includeTrigger ? [comment, ...recent.filter(c => c.id !== comment.id)] : recent)
      .slice(0, 20)
      .map((c) => ({
        id: c.id,
        text: c.text,
        sentiment: c.sentiment,
        risk: c.risk,
      }));
    const alert = await db.alert.create({
      data: { postId: comment.postId, trigger, evidence },
    });
    const job = await createJob(db, "crisis", alert.id);
    await audit(db, "SYSTEM", "CRISIS_DETECTED", alert.id, trigger);
    return job;
  });
  if (job) dispatch(job);
}
