import { randomUUID } from "node:crypto";
import { HttpError } from "../lib/errors.js";
import { adviceStillCurrent, sendAdvice } from "./replyAdvice.js";
import { containsContact, createSuggestion, deliveryBlock, expiredMessenger, suggestionKind } from "./replySuggestions.js";
import { currentAdviceConfig } from "./automationMode.js";
import { requiresRiskReview } from "./policy.js";

// PHUC-API03: hàng duyệt phản hồi hai kênh. AI chỉ SOẠN — mọi quyết định gửi
// phải qua người duyệt. Snapshot và luật ghi nhận nguồn tại thời điểm soạn;
// audit lưu các lần người duyệt sửa nội dung.
const CHANNELS = ["COMMENT", "MESSENGER"];
const MODES = ["OFF", "SEMI_AUTO", "AUTO"];
const DECISIONS = ["PENDING_APPROVAL", "READY_TO_SEND", "SKIPPED", "NEEDS_HUMAN"];

function validateSourceSnapshot(snapshot, pageId) {
  if (snapshot === undefined || snapshot === null) return null;
  if (typeof snapshot !== "object" || Array.isArray(snapshot))
    throw new HttpError(400, "Source snapshot không hợp lệ.");
  if (snapshot.pageId !== undefined && snapshot.pageId !== pageId)
    throw new HttpError(400, "Snapshot tri thức phải thuộc cùng Page với phản hồi.");
  const sources = snapshot.sources ?? [];
  if (!Array.isArray(sources))
    throw new HttpError(400, "Source snapshot không hợp lệ.");
  for (const s of sources) {
    if (!s || typeof s.id !== "string" || !Number.isInteger(s.version) || s.version < 1)
      throw new HttpError(400, "Nguồn trong snapshot phải có id và version.");
    if (s.pageId !== undefined && s.pageId !== pageId)
      throw new HttpError(400, "Nguồn trong snapshot phải thuộc cùng Page.");
  }
  return snapshot;
}

export async function createReplyDecision(db, input, { createdBy = "system" } = {}) {
  const channel = input.channel;
  const mode = input.mode;
  const decision = input.decision || "PENDING_APPROVAL";
  if (!CHANNELS.includes(channel)) throw new HttpError(400, "Kênh phải là COMMENT hoặc MESSENGER.");
  if (!MODES.includes(mode)) throw new HttpError(400, "Chế độ phải là OFF, SEMI_AUTO hoặc AUTO.");
  if (!DECISIONS.includes(decision)) throw new HttpError(400, "Loại quyết định không hợp lệ.");
  const inboundText = typeof input.inboundText === "string" ? input.inboundText.trim() : "";
  if (!inboundText || inboundText.length > 5000)
    throw new HttpError(400, "Nội dung đầu vào phải từ 1 đến 5000 ký tự.");
  const replyText = typeof input.replyText === "string" ? input.replyText.trim() : "";
  if (replyText.length > 2000) throw new HttpError(400, "Câu trả lời tối đa 2000 ký tự.");
  if (decision === "READY_TO_SEND" && mode !== "AUTO")
    throw new HttpError(400, "Chỉ chế độ AUTO mới được READY_TO_SEND; SEMI_AUTO phải chờ duyệt.");
  const pageId = String(input.pageId || "default");
  const sourceSnapshot = validateSourceSnapshot(input.sourceSnapshot, pageId);
  return db.$transaction(async (tx) => {
    const record = await tx.replyDecision.create({
      data: {
        id: randomUUID(),
        pageId,
        channel,
        inboundId: input.inboundId || null,
        inboundText,
        mode,
        decision,
        ruleId: input.ruleId || null,
        replyText: replyText || null,
        sourceSnapshot,
        reason: input.reason ? String(input.reason).slice(0, 1000) : null,
        status: "PENDING",
      },
    });
    await tx.auditLog.create({
      data: { actor: createdBy, action: "reply_decision.create", entityId: record.id, detail: `${channel}/${mode}/${decision}` },
    });
    return record;
  });
}

const changedMessage = "Quyết định phản hồi đã thay đổi. Tải lại và kiểm tra nội dung mới nhất.";

async function getReplyDecision(tx, id) {
  const record = await tx.replyDecision.findUnique({ where: { id } });
  if (!record) throw new HttpError(404, "Không tìm thấy quyết định phản hồi.");
  return record;
}

function checkReplyVersion(record, expectedUpdatedAt) {
  if (expectedUpdatedAt === undefined) return;
  const timestamp = typeof expectedUpdatedAt === "string" ? Date.parse(expectedUpdatedAt) : NaN;
  if (!Number.isFinite(timestamp)) throw new HttpError(400, "Phiên bản phản hồi không hợp lệ.");
  if (record.updatedAt.getTime() !== timestamp) throw new HttpError(409, changedMessage);
}

function pendingReply(record) {
  return {
    id: record.id,
    status: "PENDING",
    updatedAt: record.updatedAt,
    replyText: record.replyText,
    decision: record.decision,
  };
}

function validateReply(replyText) {
  const text = typeof replyText === "string" ? replyText.trim() : "";
  if (!text || text.length > 2000)
    throw new HttpError(400, "Câu trả lời phải từ 1 đến 2000 ký tự.");
  return text;
}

// Do not hold a DB transaction across inference. A stale response may never
// overwrite another reviewer's draft, decision or changed inbound.
export async function suggestReplyDecision(db, id, { reviewer, expectedUpdatedAt }, dependencies) {
  if (!reviewer || !expectedUpdatedAt) throw new HttpError(400, "Cần xác nhận phiên bản phản hồi đang xem.");
  const record = await db.replyDecision.findUnique({ where: { id }, include: { advice: true } });
  if (!record) throw new HttpError(404, "Không tìm thấy quyết định phản hồi.");
  checkReplyVersion(record, expectedUpdatedAt);
  const { replyText, ...evidence } = await createSuggestion(db, record, dependencies);
  return db.$transaction(async tx => {
    const advice = await tx.adviceInbound.findUnique({ where: { id: record.adviceKey } });
    if (!advice || +advice.updatedAt !== +record.advice.updatedAt || !suggestionKind({ ...record, advice }))
      throw new HttpError(409, changedMessage);
    if (!expiredMessenger({ ...record, advice })) await currentAdviceConfig(tx, advice);
    const acknowledgement = evidence.acknowledgement || evidence.reviewDraft;
    // Regenerating a previously ungrounded answer can now find valid sources.
    // Retire the old choice so the new evidence is always rechecked on delivery.
    const snapshot = { ...record.sourceSnapshot };
    delete snapshot.acknowledgement;
    delete snapshot.reviewDraft;
    const data = {
      replyText, decision: "PENDING_APPROVAL",
      sourceSnapshot: { ...snapshot, ...evidence },
      reason: acknowledgement ? record.reason : "REVIEWER_REQUESTED_DRAFT",
      updatedAt: new Date(Math.max(Date.now(), +record.updatedAt + 1)),
    };
    if (!acknowledgement && !await adviceStillCurrent(tx, { ...record, ...data, advice }))
      throw new HttpError(409, "Nguồn đã thay đổi. Hãy kiểm tra lại trước khi soạn.");
    const { count } = await tx.replyDecision.updateMany({
      where: { ...pendingReply(record), sendStatus: null, attemptedAt: null }, data,
    });
    if (!count) throw new HttpError(409, changedMessage);
    await tx.auditLog.create({ data: { actor: reviewer, action: "reply_decision.suggest", entityId: id } });
    return getReplyDecision(tx, id);
  });
}

export async function reviewReplyDecision(db, id, { approve, reviewer, reason, expectedUpdatedAt, confirmSend, replyText } = {}) {
  const status = approve ? "APPROVED" : "REJECTED";
  const immediate = approve && replyText !== undefined;
  return db.$transaction(async (tx) => {
    const record = await getReplyDecision(tx, id);
    if (!immediate && record.status === status) return record;
    if (record.status !== "PENDING") throw new HttpError(409, changedMessage);
    checkReplyVersion(record, expectedUpdatedAt);
    if (immediate && (!reviewer || !record.adviceKey || record.attemptedAt || record.sendStatus))
      throw new HttpError(409, "Không thể gửi từ hội thoại này.");
    if (approve && record.adviceKey && confirmSend !== true)
      throw new HttpError(400, "Cần xác nhận gửi chính nội dung đang xem lên Facebook.");
    if (approve && record.adviceKey && expectedUpdatedAt === undefined)
      throw new HttpError(400, "Cần xác nhận phiên bản phản hồi đang xem.");
    if (approve && record.decision === "NEEDS_HUMAN")
      throw new HttpError(409, "Ca này được đánh dấu cần người xử lý; xem lý do trước khi duyệt.");
    if (approve && (record.decision === "SKIPPED" || !record.replyText?.trim()))
      throw new HttpError(409, "Cần một bản trả lời hợp lệ trước khi duyệt.");
    const finalText = immediate ? validateReply(replyText) : record.replyText;
    const reviewedAt = new Date();
    if (approve && record.adviceKey) {
      const advice = await tx.adviceInbound.findUnique({ where: { id: record.adviceKey } });
      const candidate = { ...record, advice, replyText: finalText };
      const block = immediate && deliveryBlock(candidate);
      if (block) throw new HttpError(409, block);
      if (immediate && requiresRiskReview(finalText))
        throw new HttpError(409, "Nội dung phản hồi có dấu hiệu rủi ro. Hãy kiểm tra lại.");
      if (record.sourceSnapshot?.acknowledgement || record.sourceSnapshot?.reviewDraft) {
        if (!immediate) throw new HttpError(409, "Cần xác nhận trực tiếp lời tiếp nhận trước khi gửi.");
        if (containsContact(finalText))
          throw new HttpError(400, "Hãy bỏ thông tin liên hệ và liên kết khỏi lời tiếp nhận.");
        Object.assign(candidate, { status, reviewedAt, reviewedBy: reviewer });
      }
      if (!advice || !await adviceStillCurrent(tx, candidate) ||
          (advice.channel === "MESSENGER" && Date.now() - advice.incomingAt >= 86400000))
        throw new HttpError(409, "Nguồn, cấu hình hoặc nội dung gốc không còn hợp lệ. Hãy kiểm tra lại trước khi duyệt.");
    }
    const { count } = await tx.replyDecision.updateMany({
      where: pendingReply(record),
      data: {
        status,
        ...(record.adviceKey ? { sendStatus: approve ? "PENDING" : "SKIPPED" } : {}),
        reviewedBy: reviewer || null,
        reviewedAt,
        ...(immediate ? { replyText: finalText } : {}),
        reason: reason ? String(reason).slice(0, 1000) : record.reason,
      },
    });
    if (!count) {
      const current = await getReplyDecision(tx, id);
      if (!immediate && current.status === status) return current;
      throw new HttpError(409, changedMessage);
    }
    if (immediate && finalText !== record.replyText)
      await tx.auditLog.create({ data: { actor: reviewer, action: "reply_decision.edit", entityId: id,
        detail: "Đã sửa nội dung trước khi gửi" } });
    await tx.auditLog.create({
      data: {
        actor: reviewer || "system",
        action: approve ? "reply_decision.approve" : "reply_decision.reject",
        entityId: id,
        detail: reason ? String(reason).slice(0, 200) : null,
      },
    });
    return getReplyDecision(tx, id);
  });
}

// Commit the reviewed text before asking the existing, single-claim delivery
// path to send it. If a worker won the race, return the actual stored state.
export async function reviewAndSendReply(db, id, { reviewer, expectedUpdatedAt, confirmSend, replyText }, dependencies) {
  await reviewReplyDecision(db, id, {
    approve: true, reviewer, expectedUpdatedAt, confirmSend, replyText: replyText ?? "",
  });
  await sendAdvice(db, id, dependencies);
  return getReplyDecision(db, id);
}

// Sửa nội dung soạn sẵn — chỉ khi chưa duyệt; audit ghi rõ đã sửa.
export async function editReplyDecision(db, id, { replyText, editor, expectedUpdatedAt }) {
  const text = validateReply(replyText);
  return db.$transaction(async (tx) => {
    const record = await getReplyDecision(tx, id);
    if (record.status !== "PENDING")
      throw new HttpError(409, "Quyết định đã được xử lý; không sửa được nữa.");
    checkReplyVersion(record, expectedUpdatedAt);
    const updatedAt = new Date(Math.max(Date.now(), record.updatedAt.getTime() + 1));
    const { count } = await tx.replyDecision.updateMany({
      where: pendingReply(record),
      data: { replyText: text, decision: "PENDING_APPROVAL", updatedAt },
    });
    if (!count) throw new HttpError(409, changedMessage);
    await tx.auditLog.create({
      data: { actor: editor || "system", action: "reply_decision.edit", entityId: id, detail: "Đã sửa nội dung soạn sẵn" },
    });
    return getReplyDecision(tx, id);
  });
}

export async function listReplyDecisions(db, { pageId, channel, status } = {}) {
  const records = await db.replyDecision.findMany({
    where: {
      ...(pageId ? { pageId } : {}),
      ...(channel ? { channel } : {}),
      ...(status ? { status } : {}),
    },
    include: { advice: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const pending = records.filter(r => r.advice && r.status === "PENDING");
  const channels = pending.length ? await db.automationChannel.findMany({
    where: { pageId: { in: [...new Set(pending.map(r => r.pageId))] } },
  }) : [];
  return records.map(record => {
    const { advice } = record;
    const changed = advice && record.status === "PENDING" && !channels.some(c =>
      c.pageId === record.pageId && c.channel === record.channel && c.mode !== "OFF" &&
      c.mode === record.mode && c.version === advice.configVersion);
    const block = deliveryBlock(record) || (changed ? "Kênh đã tắt hoặc cấu hình đã thay đổi từ khi nhận tin." : null);
    return {
      ...record, suggestionKind: changed && !expiredMessenger(record) ? null : suggestionKind(record), deliveryBlock: block,
      advice: advice && { incomingAt: advice.incomingAt, createdAt: advice.createdAt },
    };
  });
}
