import { HttpError, audit } from "../lib/errors.js";
import { createFacebookClient, facebookLink, FacebookError } from "./facebook.js";
import { getPrConfig, lockPrContent, prApprovalCurrent } from "./pr.js";

const publicationKey = schedule => `facebook:${schedule.externalPostId}`;
const verifiedPublication = schedule => schedule?.target === "FACEBOOK" &&
  schedule.status === "PUBLISHED" && !!schedule.publishedAt && /^\d+$/.test(schedule.pageId || "") &&
  new RegExp(`^${schedule.pageId}_\\d+$`).test(schedule.externalPostId || "");
const reviewedForPage = (content, pageId, version) =>
  content?.pageId === pageId && prApprovalCurrent(content) && content.version === version;

export async function preparePrSelection(tx, pageId, input) {
  const id = input?.contentId;
  if (!id && input == null) return { prContentId: null, prContentVersion: null, prConfigVersion: null };
  if (!pageId || typeof id !== "string" || id.length < 1 || id.length > 100 ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw new HttpError(400, "Chọn một phiên bản PR đã duyệt cho bài Facebook.");
  const config = await getPrConfig(tx, pageId, { lock: true });
  if (config.mode === "OFF") throw new HttpError(409, "Chế độ gửi comment PR của Page đang tắt.");
  const content = await lockPrContent(tx, id);
  if (!reviewedForPage(content, pageId, input.expectedVersion))
    throw new HttpError(409, "Nội dung PR đã thay đổi hoặc chưa được duyệt cho Page này.");
  return { prContentId: id, prContentVersion: content.version, prConfigVersion: config.version };
}

// Called in the same transaction as publication confirmation, including
// manual confirmation of a previously ambiguous Facebook publication.
export async function queuePrForPublication(tx, schedule) {
  if (!schedule.prContentId || !verifiedPublication(schedule)) return;
  const config = await getPrConfig(tx, schedule.pageId, { lock: true });
  if (config.version !== schedule.prConfigVersion || config.mode === "OFF") {
    await audit(tx, "SYSTEM", "PR_COMMENT_SKIPPED", schedule.id, "PR_CONFIG_CHANGED");
    return;
  }
  const content = await lockPrContent(tx, schedule.prContentId);
  if (!reviewedForPage(content, schedule.pageId, schedule.prContentVersion)) {
    await audit(tx, "SYSTEM", "PR_COMMENT_SKIPPED", schedule.id, "PR_CONTENT_CHANGED");
    return;
  }
  const { count } = await tx.prOutbox.createMany({
    data: [{
      publicationKey: publicationKey(schedule), postId: schedule.postId, scheduleId: schedule.id, pageId: schedule.pageId,
      contentId: content.id, contentSnapshot: { contentId: content.id, version: content.version, text: content.text },
      configVersion: config.version, status: config.mode === "AUTO" ? "PENDING" : "WAITING_APPROVAL",
    }],
    skipDuplicates: true,
  });
  if (count) await audit(tx, "SYSTEM", "PR_COMMENT_QUEUED", schedule.id, config.mode);
}

export async function listPrDeliveryCandidates(db, pageId, now = new Date()) {
  await db.prOutbox.updateMany({
    where: { configVersion: { not: null }, status: "SENDING", attemptedAt: { lt: new Date(+now - 5 * 60000) } },
    data: { status: "UNCERTAIN", error: "Chưa rõ kết quả gửi. Đối soát comment trên Page trước khi xử lý tiếp." },
  });
  if (!pageId || pageId === "default") return [];
  return db.prOutbox.findMany({
    where: { pageId, configVersion: { not: null }, status: "PENDING", externalId: null },
    select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 10,
  });
}

async function transitionUnsent(db, id, pageId, { actor, expectedVersion, now = new Date() } = {}) {
  const previous = actor ? "WAITING_APPROVAL" : "PENDING";
  return db.$transaction(async tx => {
    const row = await tx.prOutbox.findUnique({ where: { id } });
    if (!row || row.pageId !== pageId || row.status !== previous || row.configVersion == null ||
        !row.contentId || !row.scheduleId || row.externalId) return null;
    const config = await getPrConfig(tx, pageId, { lock: true });
    const content = await lockPrContent(tx, row.contentId);
    const schedule = await tx.postSchedule.findUnique({ where: { id: row.scheduleId } });
    const snapshot = row.contentSnapshot;
    if (actor && snapshot?.version !== expectedVersion) return null;
    const versionIsCurrent = config.version === row.configVersion && config.version === schedule?.prConfigVersion;
    const modeAllows = actor ? config.mode === "SEMI_AUTO" : config.mode === "AUTO" || (config.mode === "SEMI_AUTO" && !!row.confirmedBy);
    const valid = versionIsCurrent && modeAllows && verifiedPublication(schedule) &&
      schedule.pageId === pageId && schedule.postId === row.postId && publicationKey(schedule) === row.publicationKey &&
      schedule.prContentId === row.contentId && schedule.prContentVersion === snapshot?.version &&
      reviewedForPage(content, pageId, snapshot?.version) && snapshot?.contentId === row.contentId && snapshot?.text === content.text;
    const data = !valid
      ? { status: "CANCELLED", error: "Cấu hình, nội dung duyệt hoặc bài đăng đã thay đổi." }
      : actor ? { status: "PENDING", confirmedBy: actor } : { status: "SENDING", attemptedAt: now };
    const changed = await tx.prOutbox.updateMany({ where: { id, status: previous, externalId: null }, data });
    if (!changed.count) return null;
    const action = !valid ? "PR_COMMENT_CANCELLED" : actor ? "PR_COMMENT_CONFIRMED" : "PR_COMMENT_SEND_STARTED";
    await audit(tx, actor || "SYSTEM", action, id);
    return valid ? { text: snapshot.text, externalPostId: schedule.externalPostId } : null;
  });
}

export async function confirmPrDelivery(db, id, pageId, { expectedVersion, actor }) {
  if (!actor || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
    throw new HttpError(400, "Cần số phiên bản PR đã xem.");
  if (!await transitionUnsent(db, id, pageId, { expectedVersion, actor }))
    throw new HttpError(409, "Comment PR không còn chờ xác nhận cho phiên bản này.");
}

async function recordDelivery(db, id, statuses, data, actor = "SYSTEM") {
  return db.$transaction(async tx => {
    const changed = await tx.prOutbox.updateMany({ where: { id, status: { in: statuses }, externalId: null }, data });
    if (changed.count) await audit(tx, actor, `PR_COMMENT_${data.status}`, id, data.externalId ?? "");
    return changed.count > 0;
  });
}

export async function sendPrDelivery(db, id, pageId, { clientFactory = createFacebookClient } = {}) {
  if (!await db.prOutbox.findFirst({ where: { id, pageId, status: "PENDING", configVersion: { not: null }, externalId: null }, select: { id: true } }))
    return { status: "IGNORED" };
  let client;
  let checkedPage = false;
  try {
    client = clientFactory();
    if (client.pageId === pageId) {
      await client.identity();
      checkedPage = true;
    }
  } catch {
    // The Page check does not transmit a comment.
  }
  const work = await transitionUnsent(db, id, pageId);
  if (!work) return { status: "IGNORED" };
  let data;
  if (!checkedPage) data = { status: "FAILED", error: "Chưa xác minh được kết nối Page để gửi comment PR." };
  else {
    try {
      const externalId = await client.addTopLevelComment(work.externalPostId, work.text);
      if (!/^\d+_\d+$/.test(externalId || "")) throw new FacebookError("Thiếu ID comment đã gửi.", true);
      data = { status: "SENT", externalId, error: null };
    } catch (error) {
      const uncertain = !(error instanceof FacebookError) || error.uncertain;
      data = uncertain
        ? { status: "UNCERTAIN", error: "Chưa rõ kết quả gửi. Đối soát comment trên Page." }
        : { status: "FAILED", error: "Facebook từ chối gửi comment PR." };
    }
  }
  await recordDelivery(db, id, ["SENDING", "UNCERTAIN"], data);
  return { status: data.status };
}

export async function reconcilePrDelivery(db, id, pageId, externalId, actor, clientFactory = createFacebookClient) {
  if (typeof externalId !== "string" || !/^\d+_\d+$/.test(externalId) || externalId.length > 100)
    throw new HttpError(400, "ID comment Facebook không hợp lệ.");
  const row = await db.prOutbox.findUnique({ where: { id } });
  const schedule = row?.scheduleId ? await db.postSchedule.findUnique({ where: { id: row.scheduleId } }) : null;
  if (row?.pageId !== pageId || row.status !== "UNCERTAIN" || row.configVersion == null || !row.attemptedAt || !row.contentSnapshot?.text ||
      !verifiedPublication(schedule) || schedule.pageId !== pageId ||
      publicationKey(schedule) !== row.publicationKey)
    throw new HttpError(409, "Chỉ đối soát comment PR chưa rõ kết quả của Page hiện tại.");
  const client = clientFactory();
  if (client.pageId !== pageId) throw new HttpError(409, "Page đã đổi trong lúc đối soát.");
  await client.identity();
  facebookLink(schedule.externalPostId, pageId);
  const result = await client.comments(schedule.externalPostId);
  const match = result.comments.find(comment => comment.id === externalId);
  const observedAt = Date.parse(match?.created_time);
  if (match?.from?.id !== pageId || match.message !== row.contentSnapshot.text ||
      !Number.isFinite(observedAt) || observedAt < +row.attemptedAt - 60000)
    throw new HttpError(409, "Comment không khớp bài đăng, Page, nội dung hoặc thời điểm gửi.");
  if (!await recordDelivery(db, id, ["UNCERTAIN"], { status: "SENT", externalId, error: null }, actor))
    throw new HttpError(409, "Kết quả comment PR vừa thay đổi.");
}
