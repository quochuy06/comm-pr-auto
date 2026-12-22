import test from "node:test";
import assert from "node:assert/strict";
import { explainReview, snapshotMismatch } from "../src/app/replies/review.ts";

const draft = {
  pageId: "p", adviceKey: "a", channel: "COMMENT", decision: "PENDING_APPROVAL",
  replyText: "Mở từ 7h", status: "PENDING", reason: "MODE_REQUIRES_REVIEW",
};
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
