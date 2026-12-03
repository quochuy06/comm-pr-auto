import { HttpError, choice, audit } from "../lib/errors.js";
import { createFacebookClient, facebookMessage } from "./facebook.js";
import { reconcileFacebookPost } from "./facebookPublishing.js";
import { reconcilePrDelivery } from "./prDelivery.js";

const types = ["POST", "PR", "REPLY", "ADVICE", "GREETING"];
const models = { POST: "postSchedule", PR: "prOutbox", REPLY: "facebookReply", ADVICE: "replyDecision", GREETING: "facebookInboxReply" };
const pending = type => type === "ADVICE" ? { sendStatus: "UNCERTAIN" } : { status: "UNCERTAIN" };

export async function reconciliationCandidates(db, pageId, now = new Date()) {
  for (const model of ["postSchedule", "facebookReply", "facebookInboxReply"]) {
    await db[model].updateMany({ where: { pageId, status: "SENDING", attemptedAt: { lt: new Date(+now - 300000) } }, data: { status: "UNCERTAIN" } });
  }
  const adviceReplies = await db.replyDecision.findMany({ where: { pageId, sendStatus: { in: ["UNCERTAIN", "SENDING"] }, advice: { commentId: { not: null } } },
    select: { advice: { select: { commentId: true } } } });
  await db.prOutbox.updateMany({ where: { pageId, status: "SENDING", attemptedAt: { lt: new Date(+now - 300000) } }, data: { status: "UNCERTAIN" } });
  await db.replyDecision.updateMany({ where: { pageId, sendStatus: "SENDING", attemptedAt: { lt: new Date(+now - 300000) } }, data: { sendStatus: "UNCERTAIN" } });
  const groups = await Promise.all(types.map(async type => {
    const rows = await db[models[type]].findMany({ where: { pageId, ...pending(type),
      ...(type === "POST" ? { target: "FACEBOOK" } : {}),
      ...(type === "REPLY" ? { commentId: { notIn: adviceReplies.map(row => row.advice.commentId) } } : {}),
    }, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 5, select: { id: true } });
    return rows.map(row => ({ type, id: row.id }));
  }));
  return groups.flat();
}

async function recordFor(db, pageId, input) {
  const type = choice(input?.type, types, "Loại gửi");
  if (typeof input.id !== "string" || input.id.length > 100) throw new HttpError(400, "ID đối soát không hợp lệ.");
  const row = await db[models[type]].findFirst({ where: { id: input.id, pageId, ...pending(type) },
    ...(type === "POST" ? { include: { post: true } } : {}),
    ...(type === "REPLY" ? { include: { comment: true } } : {}),
    ...(type === "ADVICE" ? { include: { advice: true } } : {}),
  });
  return { type, row };
}

// Evidence lookup performs GET requests only. No outbound message content leaves this boundary.
export async function inspectUncertainSend(db, pageId, input, clientFactory = createFacebookClient) {
  const { type, row } = await recordFor(db, pageId, input);
  if (!row) return { ...input, status: "IGNORED" };
  const result = { type, id: row.id, status: "NEEDS_HUMAN" };
  try {
    if (!row.attemptedAt || type === "GREETING" || (type === "ADVICE" && row.channel === "MESSENGER")) return result;
    const client = clientFactory();
    if (client.pageId !== pageId) return result;
    await client.identity();
    let evidence, text;
    if (type === "POST") {
      const competing = await db.postSchedule.count({ where: { pageId, target: "FACEBOOK", contentHash: row.contentHash,
        status: { in: ["SENDING", "UNCERTAIN", "PUBLISHED"] }, attemptedAt: { gte: new Date(+row.attemptedAt - 360000), lte: new Date(+row.attemptedAt + 360000) } } });
      if (competing !== 1) return result;
      evidence = await client.publishedPosts();
      text = facebookMessage(row.post);
    } else if (type === "PR") {
      const schedule = await db.postSchedule.findUnique({ where: { id: row.scheduleId || "" } });
      if (schedule?.pageId !== pageId || !schedule.externalPostId) return result;
      evidence = await client.comments(schedule.externalPostId);
      text = row.contentSnapshot?.text;
    } else {
      const parent = type === "ADVICE" ? row.advice?.remoteId : row.comment?.externalId;
      if (!parent) return result;
      evidence = await client.replies(parent);
      text = type === "ADVICE" ? row.replyText : row.text;
    }
    const matches = (evidence.posts ?? evidence.comments).filter(item => item.from?.id === pageId && text && item.message === text &&
      Date.parse(item.created_time) >= +row.attemptedAt - 60000 && Date.parse(item.created_time) <= +row.attemptedAt + 300000);
    if (evidence.complete && matches.length === 1) return { ...result, status: "MATCHED", externalId: matches[0].id };
    return result;
  } catch {
    return { ...result, status: "SERVICE_ERROR" };
  } finally {
    // Rotate inspected items so old unresolved cases cannot starve the queue.
    await db[models[type]].updateMany({ where: { id: row.id, pageId, ...pending(type), updatedAt: row.updatedAt }, data: { updatedAt: new Date() } });
  }
}

export async function confirmUncertainSend(db, pageId, input, clientFactory = createFacebookClient) {
  const evidence = await inspectUncertainSend(db, pageId, input, clientFactory);
  if (evidence.status !== "MATCHED" || evidence.externalId !== input.externalId) return evidence;
  const { type, row } = await recordFor(db, pageId, input);
  if (!row) return { type, id: input.id, status: "IGNORED" };
  if (type === "POST") await reconcileFacebookPost(db, row.id, input.externalId, "RECONCILIATION", clientFactory());
  else if (type === "PR") await reconcilePrDelivery(db, row.id, pageId, input.externalId, "RECONCILIATION", clientFactory);
  else await db.$transaction(async tx => {
    const changed = await tx[models[type]].updateMany({ where: { id: row.id, pageId, ...pending(type), updatedAt: row.updatedAt },
      data: type === "ADVICE" ? { sendStatus: "SENT", externalReplyId: input.externalId, sendError: null }
        : { status: "SENT", externalId: input.externalId, error: null } });
    if (!changed.count) throw new HttpError(409, "Lượt gửi vừa thay đổi.");
    if (type === "ADVICE" && row.advice?.commentId) await tx.facebookReply.updateMany({
      where: { commentId: row.advice.commentId, pageId, status: { in: ["SENDING", "UNCERTAIN"] }, text: row.replyText },
      data: { status: "SENT", externalId: input.externalId, error: null },
    });
    await audit(tx, "RECONCILIATION", "SEND_RECONCILED", row.id, type);
  });
  return { type, id: row.id, status: "CONFIRMED" };
}
