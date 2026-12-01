import { audit, HttpError, text as requireText } from "../lib/errors.js";

// HUY-API02: PR config (OFF/SEMI_AUTO/AUTO, mặc định OFF), nội dung PR có
// duyệt theo phiên bản, và outbox khóa duy nhất theo publication. CHỈ bài do
// hệ thống đăng (có PostSchedule) mới được tạo PR — một publication một PR.
const MODES = ["OFF", "SEMI_AUTO", "AUTO"];
const configId = pageId => pageId === "default" ? pageId : `page:${pageId}`;
const changedConfig = () => new HttpError(409, "Phiên bản cấu hình đã thay đổi; đọc lại trước khi lưu.");

export async function getPrConfig(db, pageId = "default", { lock = false } = {}) {
  const id = configId(pageId);
  if (lock) await db.$queryRaw`SELECT id FROM "PrConfig" WHERE id = ${id} FOR SHARE`;
  const config = await db.prConfig.findUnique({ where: { id } });
  return config?.pageId === pageId ? config : { id, pageId, mode: "OFF", version: 1 };
}

export async function updatePrConfig(db, { pageId = "default", mode, version }) {
  if (!MODES.includes(mode)) throw new HttpError(400, "Chế độ PR phải là OFF, SEMI_AUTO hoặc AUTO.");
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Phiên bản cấu hình không hợp lệ.");
  const id = configId(pageId);
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PrConfig" WHERE id = ${id} FOR UPDATE`;
      const current = await tx.prConfig.findUnique({ where: { id } });
      if (!current) {
        if (version !== 1) throw changedConfig();
        return tx.prConfig.create({ data: { id, pageId, mode, version: 1 } });
      }
      if (current.pageId !== pageId || current.version !== version) throw changedConfig();
      if (current.mode === mode) return current;
      const updated = await tx.prConfig.updateMany({
        where: { id, version, pageId },
        data: { mode, version: { increment: 1 } },
      });
      if (!updated.count) throw changedConfig();
      await tx.prOutbox.updateMany({
        where: { pageId, configVersion: { not: null }, status: { in: ["PENDING", "WAITING_APPROVAL"] } },
        data: { status: "CANCELLED", error: "Chế độ PR đã đổi. Lịch gửi cũ không còn hiệu lực." },
      });
      return tx.prConfig.findUniqueOrThrow({ where: { id } });
    });
  } catch (error) {
    if (error.code === "P2002") throw changedConfig();
    throw error;
  }
}

export async function createPrContent(db, { pageId = "default", text, createdBy }) {
  return db.prContent.create({
    data: { pageId, text: requireText(text, "Nội dung PR", 2000), createdBy: createdBy || null, version: 1 },
  });
}

export function prApprovalCurrent(content) {
  return content?.status === "APPROVED" && content.approvedVersion === content.version &&
    !!content.reviewedBy && !!content.reviewedAt;
}

export async function lockPrContent(tx, id) {
  await tx.$queryRaw`SELECT "id" FROM "PrContent" WHERE "id" = ${id} FOR UPDATE`;
  return tx.prContent.findUnique({ where: { id } });
}

function checkEditableVersion(content, expectedVersion, pageId) {
  if (pageId && content && ![pageId, "default"].includes(content.pageId))
    throw new HttpError(404, "Không tìm thấy nội dung PR.");
  if (!content) throw new HttpError(404, "Không tìm thấy nội dung PR.");
  if (content.status === "ARCHIVED") throw new HttpError(409, "Nội dung PR đã lưu trữ.");
  if (content.version !== expectedVersion)
    throw new HttpError(409, "Nội dung PR đã thay đổi; hãy xem lại phiên bản hiện tại.");
}

function checkExpectedVersion(expectedVersion) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
    throw new HttpError(400, "Cần số phiên bản nội dung PR đã xem.");
}

export async function approvePrContent(db, id, { expectedVersion, reviewedBy, pageId }) {
  checkExpectedVersion(expectedVersion);
  if (!reviewedBy) throw new HttpError(400, "Thiếu người duyệt nội dung PR.");
  return db.$transaction(async (tx) => {
    const content = await lockPrContent(tx, id);
    checkEditableVersion(content, expectedVersion, pageId);
    if (prApprovalCurrent(content)) return content;
    const approved = await tx.prContent.update({
      where: { id },
      data: { status: "APPROVED", approvedVersion: expectedVersion, reviewedBy, reviewedAt: new Date() },
    });
    await audit(tx, reviewedBy, "pr_content.approve", id, String(expectedVersion));
    return approved;
  });
}

export async function editPrContent(db, id, { expectedVersion, text, editedBy, pageId }) {
  checkExpectedVersion(expectedVersion);
  const body = requireText(text, "Nội dung PR", 2000);
  return db.$transaction(async (tx) => {
    const content = await lockPrContent(tx, id);
    checkEditableVersion(content, expectedVersion, pageId);
    if (content.text === body) return content;
    const draft = await tx.prContent.update({
      where: { id },
      data: {
        text: body,
        version: { increment: 1 },
        status: "DRAFT",
        approvedVersion: null,
        reviewedBy: null,
        reviewedAt: null,
      },
    });
    await tx.prOutbox.updateMany({
      where: { pageId: content.pageId, contentId: id, status: { in: ["PENDING", "WAITING_APPROVAL"] }, externalId: null },
      data: { status: "FAILED", error: "Nội dung PR đã đổi phiên bản. Phê duyệt cũ không còn hiệu lực." },
    });
    await audit(tx, editedBy, "pr_content.edit", id, String(draft.version));
    return draft;
  });
}

// Tạo/claim outbox cho một publication. Khóa duy nhất publicationKey chặn
// tạo PR thứ hai cho cùng publication. Bài phải do hệ thống đăng (có
// PostSchedule) và nội dung PR phải APPROVED đúng thời điểm tạo.
export async function createPrOutbox(db, { publicationKey, postId, scheduleId, pageId = "default", contentId }) {
  if (!publicationKey || typeof publicationKey !== "string" || publicationKey.length > 200)
    throw new HttpError(400, "publicationKey không hợp lệ.");
  if (publicationKey.startsWith("facebook:")) throw new HttpError(400, "Mã xuất bản Facebook được hệ thống cấp.");
  let schedule = null;
  if (scheduleId) {
    schedule = await db.postSchedule.findUnique({ where: { id: scheduleId } });
  } else if (postId) {
    schedule = await db.postSchedule.findUnique({ where: { postId } });
  }
  if (!schedule)
    throw new HttpError(400, "Chỉ bài do hệ thống đăng (có lịch đăng) mới được tạo PR.");
  if (schedule.target === "FACEBOOK")
    throw new HttpError(409, "Chọn nội dung PR đã duyệt khi đặt lịch Facebook.");
  if (schedule.status !== "PUBLISHED")
    throw new HttpError(409, "Bài chưa xác nhận đăng xong; chưa tạo PR.");
  try {
    return await db.$transaction(async (tx) => {
      const content = contentId ? await lockPrContent(tx, contentId) : null;
      if (contentId && (content?.pageId !== pageId || !prApprovalCurrent(content)))
        throw new HttpError(400, "Phiên bản nội dung PR phải được duyệt cho Page này trước khi tạo outbox.");
      return tx.prOutbox.create({
        data: {
          publicationKey,
          postId: schedule.postId,
          scheduleId: schedule.id,
          pageId,
          contentId: content?.id || null,
          contentSnapshot: content
            ? { contentId: content.id, version: content.approvedVersion, text: content.text }
            : null,
        },
      });
    });
  } catch (e) {
    if (e.code === "P2002")
      throw new HttpError(409, "Publication này đã có PR; không tạo trùng.");
    throw e;
  }
}
