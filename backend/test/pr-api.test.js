import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import db from "../src/prisma.js";
import { app } from "../src/app.js";
import { tokenHash } from "../src/lib/security.js";
import {
  getPrConfig,
  updatePrConfig,
  createPrContent,
  approvePrContent,
  createPrOutbox,
} from "../src/services/pr.js";

const skip = process.env.RUN_DB_TESTS !== "true";

test("PR config: mặc định OFF, CAS version, mode hợp lệ", { skip }, async () => {
  // Singleton "default": bắt đầu và kết thúc ở trạng thái không row = OFF.
  await db.prConfig.deleteMany({ where: { id: "default" } });
  try {
    assert.equal((await getPrConfig(db)).mode, "OFF");
    await assert.rejects(
      updatePrConfig(db, { mode: "AUTO", version: 2 }),
      (e) => e.status === 409, // chưa có row, chỉ chấp nhận version 1
    );
    await assert.rejects(
      updatePrConfig(db, { mode: "TỰ ĐỘNG", version: 1 }),
      (e) => e.status === 400,
    );
    const first = await updatePrConfig(db, { mode: "SEMI_AUTO", version: 1 });
    assert.equal(first.mode, "SEMI_AUTO");
    assert.equal(first.version, 1); // tạo mới giữ version 1
    const second = await updatePrConfig(db, { mode: "AUTO", version: 1 });
    assert.equal(second.mode, "AUTO");
    assert.equal(second.version, 2); // cập nhật tăng version
    // CAS: dùng version cũ là 409
    await assert.rejects(
      updatePrConfig(db, { mode: "OFF", version: 1 }),
      (e) => e.status === 409,
    );
  } finally {
    await db.prConfig.deleteMany({ where: { id: "default" } });
    await db.$disconnect();
  }
});

test("PR content + outbox: duyệt idempotent, chỉ bài hệ thống đăng, khóa publication duy nhất", { skip }, async () => {
  const postId = randomUUID();
  const scheduleId = randomUUID();
  let draftPostId;
  let manualPostId;
  let contentId;
  const keys = [];
  try {
    // Chuẩn bị: bài + lịch đăng hệ thống
    await db.post.create({
      data: { id: postId, topic: "PR test", content: "nội dung", status: "PUBLISHED" },
    });
    await db.postSchedule.create({
      data: { id: scheduleId, postId, scheduledAt: new Date(), contentHash: "h1", status: "PUBLISHED", externalPostId: "ext-" + postId },
    });

    const content = await createPrContent(db, { text: "Chúng tôi vừa ra mắt sản phẩm mới!", createdBy: "test" });
    contentId = content.id;
    await assert.rejects(
      createPrOutbox(db, { publicationKey: "post:" + postId, postId, contentId: content.id }),
      (e) => e.status === 400, // content chưa APPROVED
    );
    const approved = await approvePrContent(db, content.id, { expectedVersion: 1, reviewedBy: "reviewer" });
    assert.equal(approved.status, "APPROVED");
    assert.equal((await approvePrContent(db, content.id, { expectedVersion: 1, reviewedBy: "reviewer2" })).reviewedBy, "reviewer");

    const outbox = await createPrOutbox(db, {
      publicationKey: "post:" + postId, postId, contentId: content.id,
    });
    keys.push(outbox.publicationKey);
    assert.equal(outbox.status, "PENDING");
    assert.equal(outbox.contentSnapshot.text, "Chúng tôi vừa ra mắt sản phẩm mới!");
    assert.equal(outbox.postId, postId);

    // Khóa duy nhất: cùng publication không tạo PR thứ hai
    await assert.rejects(
      createPrOutbox(db, { publicationKey: "post:" + postId, postId, contentId: content.id }),
      (e) => e.status === 409,
    );

    // Bài CHƯA đăng xong (không externalPostId) -> 409
    draftPostId = randomUUID();
    await db.post.create({ data: { id: draftPostId, topic: "chưa đăng", status: "APPROVED" } });
    await db.postSchedule.create({
      data: { id: randomUUID(), postId: draftPostId, scheduledAt: new Date(), contentHash: "h2", status: "PENDING" },
    });
    await assert.rejects(
      createPrOutbox(db, { publicationKey: "post:" + draftPostId, postId: draftPostId }),
      (e) => e.status === 409,
    );

    // Bài không có lịch đăng (không do hệ thống đăng) -> 400
    manualPostId = randomUUID();
    await db.post.create({ data: { id: manualPostId, topic: "thủ công", status: "PUBLISHED" } });
    await assert.rejects(
      createPrOutbox(db, { publicationKey: "post:" + manualPostId, postId: manualPostId }),
      (e) => e.status === 400,
    );
  } finally {
    await db.prOutbox.deleteMany({ where: { publicationKey: { in: keys } } });
    const postIds = [postId, draftPostId, manualPostId].filter(Boolean);
    await db.postSchedule.deleteMany({ where: { postId: { in: postIds } } });
    await db.post.deleteMany({ where: { id: { in: postIds } } });
    if (contentId) {
      await db.auditLog.deleteMany({ where: { entityId: contentId } });
      await db.prContent.deleteMany({ where: { id: contentId } });
    }
    await db.$disconnect();
  }
});

test("PR approval API binds the viewed version and invalidates queued PR atomically on edit", { skip }, async () => {
  const postId = randomUUID();
  const userIds = [];
  let content;
  let server;
  try {
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const api = `http://127.0.0.1:${server.address().port}/api`;
    const call = ({ token }, path, method, body) => fetch(api + path, {
      method, headers: { "Content-Type": "application/json", Cookie: `comm_session=${token}` },
      body: JSON.stringify(body),
    });
    async function account(role) {
      const token = randomUUID();
      const { id } = await db.user.create({
        data: {
          email: `${token}@qa.invalid`, name: "QA PR", role, passwordHash: "unused",
          sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 60000) } },
        },
      });
      userIds.push(id);
      return { id, token };
    }
    const [editor, reviewer, secondReviewer] = await Promise.all([account("EDITOR"), account("REVIEWER"), account("REVIEWER")]);
    const created = await call(editor, "/pr/content", "POST", { text: "Nội dung đã xem" });
    assert.equal(created.status, 201);
    content = (await created.json()).data;
    const route = `/pr/content/${content.id}`;
    const approve = (user, expectedVersion) => call(user, route + "/approve", "POST", { expectedVersion });
    assert.equal((await approve(editor, 1)).status, 403);
    assert.equal((await approve(reviewer, undefined)).status, 400);
    const decisions = await Promise.all([approve(reviewer, 1), approve(secondReviewer, 1)]);
    assert.deepEqual(decisions.map((r) => r.status), [200, 200]);
    const data = await Promise.all(decisions.map(async (r) => (await r.json()).data));
    assert.equal(data[0].reviewedBy, data[1].reviewedBy);
    assert.equal(data[0].approvedVersion, 1);
    assert.equal(await db.auditLog.count({ where: { entityId: content.id, action: "pr_content.approve" } }), 1);
    await db.post.create({ data: { id: postId, topic: "PR approval fixture", status: "PUBLISHED" } });
    await db.postSchedule.create({
      data: { id: randomUUID(), postId, scheduledAt: new Date(), contentHash: "fixture", status: "PUBLISHED" },
    });
    const outbox = await createPrOutbox(db, { publicationKey: "post:" + postId, postId, contentId: content.id });
    assert.equal(outbox.contentSnapshot.version, 1);
    const staleEdit = await call(editor, route, "PATCH", { text: "Sửa khác", expectedVersion: 2 });
    assert.equal(staleEdit.status, 409);
    const edited = await call(editor, route, "PATCH", { text: "Nội dung thay đổi", expectedVersion: 1 });
    assert.equal(edited.status, 200);
    const next = (await edited.json()).data;
    assert.equal(next.status, "DRAFT");
    assert.equal(next.version, 2);
    assert.equal(next.approvedVersion, null);
    assert.equal(next.reviewedBy, null);
    const queued = await db.prOutbox.findUnique({ where: { id: outbox.id } });
    assert.equal(queued.status, "FAILED");
    assert.equal(queued.contentSnapshot.text, "Nội dung đã xem");
    assert.equal((await approve(reviewer, 1)).status, 409);
    assert.equal((await approve(reviewer, 2)).status, 200);
    assert.equal((await db.prOutbox.findUnique({ where: { id: outbox.id } })).status, "FAILED");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.prOutbox.deleteMany({ where: { postId } });
    await db.post.deleteMany({ where: { id: postId } });
    if (content) {
      await db.auditLog.deleteMany({ where: { entityId: content.id } });
      await db.prContent.deleteMany({ where: { id: content.id } });
    }
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
