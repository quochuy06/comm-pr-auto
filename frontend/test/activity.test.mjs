import test from "node:test";
import assert from "node:assert/strict";
import { activityDetail, formatActivity } from "../src/lib/activity.ts";

const uuid = "8ef1a089-fdeb-43bc-9f06-34b7f86a2515";
const event = (action, detail, actor = "SYSTEM") =>
  formatActivity({ action, actor, detail });

test("reply activities describe review, delivery, queueing, and escalation independently", () => {
  const comment =
    "Bình luận ngắn gọn, khen ngợi bài viết về latte art của quán.";
  assert.deepEqual(event("COMMENT_REVIEW_REQUIRED", comment, "AI"), {
    title: "Bình luận cần người duyệt",
    detail: comment,
    actor: "Trợ lý AI",
  });
  assert.deepEqual(
    event("FACEBOOK_REPLY_SENT", "122124953013515524_1568147811802437"),
    {
      title: "Đã gửi phản hồi trên Facebook",
      actor: "Hệ thống",
      detail: "",
    },
  );
  const queued = event(
    "FACEBOOK_TEMPLATE_REPLY_QUEUED",
    null,
    "TEMPLATE_POLICY",
  );
  assert.match(queued.title, /xếp hàng/);
  assert.doesNotMatch(queued.title, /đã gửi/i);
  assert.equal(queued.actor, "Trả lời theo mẫu");
  const advice = (detail) =>
    event("REPLY_ADVICE_DECIDED", detail, "ADVICE_POLICY");
  assert.match(advice("RISK_REQUIRES_REVIEW").detail, /rủi ro/);
  assert.match(advice("SOURCE_AND_REVIEW_PASSED").detail, /kiểm tra/);
  assert.match(event("REPLY_ADVICE_ESCALATED").title, /quá hạn/);
  assert.match(event("REPLY_ADVICE_DELIVERY", "SENT").title, /Đã gửi/);
  assert.match(
    event("REPLY_ADVICE_DELIVERY", "UNCERTAIN").title,
    /Cần kiểm tra/,
  );
  assert.match(event("REPLY_ADVICE_DELIVERY", "FAILED").title, /thất bại/);
});

test("IDs, hashes, JSON, URLs, internal action keys and unrecognized actors are never shown", () => {
  for (const value of [
    uuid,
    "1234_3456",
    "1447851201736754",
    "text/plain",
    "FACEBOOK_NEW_CODE",
    "Bài " + uuid,
    "Mã 3124",
    "HTTP 403",
    "ID 42",
    "Thông báo từ some.internal",
    "file.pdf",
    "Đã nhận REQUEST_KEY",
    "https://example.org/?access_token=secret",
    '{"extra":"secret"}',
  ]) {
    assert.equal(activityDetail(value), "", value);
  }
  assert.equal(
    activityDetail("Cần xác minh · Page 1447851201736754"),
    "Cần xác minh",
  );
  for (const action of [
    "NEW_EVENT",
    "constructor",
    "video_asset.approve",
    "reply_decision.edit",
  ]) {
    for (const actor of ["staff@example.com", uuid, "NEW_ACTOR", "toString"]) {
      const item = event(action, uuid, actor);
      assert.ok(item.title && item.actor);
      assert.equal(item.detail, "");
      assert.notEqual(item.title, action);
      assert.notEqual(item.actor, actor);
    }
  }
});

test("structured events expose only selected business information", () => {
  const automation = event(
    "AUTOMATION_CHANNEL_UPDATED",
    JSON.stringify({
      pageId: "12345678",
      channel: "COMMENT",
      mode: "SEMI_AUTO",
      version: 9,
    }),
  );
  assert.equal(automation.detail, "Bình luận · Bán tự động");
  assert.equal(event("AUTOMATION_CHANNEL_UPDATED", "{bad").detail, "");
  const review = event(
    "KNOWLEDGE_REVIEW",
    JSON.stringify({ decision: "REJECT", reason: "Sai giờ mở cửa" }),
  );
  assert.match(review.title, /từ chối/);
  assert.equal(review.detail, "Sai giờ mở cửa");
  assert.equal(
    event("POST_PUBLISHED", "Facebook 12345678; 99999; lịch " + uuid).detail,
    "Facebook",
  );
  const scheduled = event(
    "POST_SCHEDULED",
    "2026-12-25T10:17:00.000Z · FACEBOOK · Page 12345678",
  );
  assert.match(scheduled.detail, /Facebook.*17:17/);
  assert.doesNotMatch(scheduled.detail, /12345678/);
  assert.match(event("video_schedule.uploaded", uuid).title, /tải video lên/);
  assert.match(event("video_schedule.published", uuid).title, /Đã đăng video/);
});

test("reviewers can still read dates, prices and scores in explanations", () => {
  const note =
    "Cần xác minh giá 49.000 đồng, hạn áp dụng 31/12/2026 và điểm 4/5.";
  assert.equal(activityDetail(note), note);
  assert.equal(activityDetail(note + " · text/plain"), note);
});

test("personal account events keep credentials and identifiers out of the dashboard", () => {
  for (const [action, title] of [
    ["PROFILE_UPDATED", "Đã cập nhật hồ sơ cá nhân"],
    ["EMAIL_CHANGED", "Đã đổi email đăng nhập"],
    ["PASSWORD_CHANGED", "Đã đổi mật khẩu"],
    ["OTHER_SESSIONS_REVOKED", "Đã đăng xuất các phiên khác"],
  ]) {
    assert.deepEqual(event(action, "private@example.test", "EDITOR"), {
      title, actor: "Biên tập viên", detail: "",
    });
  }
});
