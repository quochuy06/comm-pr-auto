import test from "node:test";
import assert from "node:assert/strict";
import { explainReview, replyMenu, snapshotMismatch } from "../src/app/replies/review.ts";

const draft = {
  pageId: "p", adviceKey: "a", channel: "COMMENT", decision: "PENDING_APPROVAL",
  replyText: "Mở từ 7h", status: "PENDING", reason: "MODE_REQUIRES_REVIEW",
};
const menuUrl = "https://top2lowcode.io.vn/media/hien-menu-cc3c827dc8.png";
const menuDraft = {
  ...draft, inboundText: "Cho em xin thực đơn", replyText: "Mời bạn xem nhé. " + menuUrl,
  sourceSnapshot: {
    pageId: "p", requestId: "a",
    sources: [{ pageId: "p", excerpt: "Menu?\nMời bạn xem nhé. " + menuUrl }],
  },
};

test("show a sourced menu attachment on drafts and approved history without changing the editable reply", () => {
  const expected = { url: menuUrl, caption: "Mời bạn xem nhé." };
  for (const inboundText of ["Xin MENU?", "Thực   đơn", "bảng giá", "thuc don quan"]) {
    assert.deepEqual(replyMenu({ ...menuDraft, inboundText }), expected);
    assert.deepEqual(replyMenu({ ...menuDraft, inboundText, channel: "MESSENGER",
      status: "APPROVED", decision: "READY_TO_SEND", sendStatus: "SENT" }), expected);
  }
  assert.deepEqual(replyMenu({ ...menuDraft, replyText: menuUrl }), { url: menuUrl, caption: "" });
  assert.equal(menuDraft.replyText, expected.caption + " " + menuUrl);
});

test("do not load attachments from customer input, unrelated responses or unverified URLs", () => {
  for (const patch of [
    { inboundText: "Quán có bánh ngọt không?" }, { inboundText: "submenu" },
    { inboundText: "Menu " + menuUrl, replyText: "Dạ có." }, { adviceKey: null },
    { status: "REJECTED" }, { decision: "NEEDS_HUMAN" }, { sourceSnapshot: null },
    { pageId: "other" }, { adviceKey: "other" },
    { sourceSnapshot: { ...menuDraft.sourceSnapshot, sources: [] } },
    { replyText: menuUrl.replace("cc3c827dc8", "ffffffffff") },
  ]) assert.equal(replyMenu({ ...menuDraft, ...patch }), null);

  for (const replyText of [
    menuUrl.replace("https:", "http:"), menuUrl.replace(".vn/", ".vn.example.org/"),
    menuUrl.replace("cc3c827dc8", "CC3C827DC8"), menuUrl.replace("cc3c827dc8", "123"),
    menuUrl + "?q=1", menuUrl + "#x", menuUrl + " nhé", "prefix" + menuUrl,
  ]) {
    const sources = [{ pageId: "p", excerpt: replyText }];
    assert.equal(replyMenu({ ...menuDraft, replyText, sourceSnapshot: { ...menuDraft.sourceSnapshot, sources } }), null);
  }
});
test("review before public or private delivery", () => {
  const review = explainReview(draft);
  assert.equal(review.blocked, false);
  assert.match(review.reason, /bán tự động/);
  assert.match(review.next, /công khai/);
  assert.match(explainReview({ ...draft, channel: "MESSENGER" }).next, /tin nhắn riêng/);
  assert.equal(explainReview({ ...draft, replyText: " " }).blocked, true);
  assert.equal(explainReview({ ...draft, adviceKey: null }).next, undefined);
});
test("editing alone cannot restore blocked inbound or expired Messenger window", () => {
  for (const reason of ["SOURCE_CHANGED", "MISSING_APPROVED_SOURCES", "KNOWLEDGE_CONFLICT",
    "KEYWORD_CONFLICT", "RISK_REQUIRES_REVIEW", "AI_NOT_PASSED", "MESSENGER_WINDOW_CLOSED"]) {
    const review = explainReview({ ...draft, reason });
    assert.equal(review.blocked, true);
    assert.notEqual(review.reason, reason);
  }
  assert.match(explainReview({ ...draft, sendStatus: "SKIPPED" }).title, /bỏ qua/);
  assert.equal(explainReview({ ...draft, decision: "NEEDS_HUMAN" }).blocked, true);
});
test("explain only matching AI telemetry and preserve reviewer comments", () => {
  const failed = { ...draft, reason: "AI_NOT_PASSED" };
  const call = { requestId: "a", task: "community.classify", errorCode: "LOCAL_TIMEOUT" };
  const sourceSnapshot = { requestId: "a", pageId: "p", classificationTelemetry: call };
  const decision = { ...failed, sourceSnapshot };
  assert.match(explainReview(decision).reason, /Phân loại.*Ollama/);
  assert.equal(explainReview({ ...decision, status: "REJECTED", reason: "Sai giờ" }).reason, "Sai giờ");
  const mismatch = { ...decision, pageId: "q" };
  assert.equal(snapshotMismatch(mismatch), true);
  assert.doesNotMatch(explainReview(mismatch).reason, /Ollama/);
  const wrongCall = { ...sourceSnapshot, classificationTelemetry: { ...call, requestId: "b" } };
  assert.doesNotMatch(explainReview({ ...failed, sourceSnapshot: wrongCall }).reason, /Ollama/);
});
