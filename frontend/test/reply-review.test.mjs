import test from "node:test";
import assert from "node:assert/strict";
import { canRequestSuggestion, deliveryNotice, explainReview, isCallNotice, messengerTiming, replyMenu, sendIssue, snapshotMismatch } from "../src/app/replies/review.ts";

const draft = {
  pageId: "p", adviceKey: "a", channel: "COMMENT", decision: "PENDING_APPROVAL",
  replyText: "Mở từ 7h", status: "PENDING", reason: "MODE_REQUIRES_REVIEW",
};
const menuUrl = "https://top2lowcode.io.vn/media/hien-menu-cc3c827dc8.png";
const menuDraft = {
  ...draft, channel: "MESSENGER", inboundText: "Cho em xin thực đơn", replyText: "Mời bạn xem nhé. " + menuUrl,
  sourceSnapshot: {
    pageId: "p", requestId: "a",
    sources: [{ pageId: "p", excerpt: "Menu?\nMời bạn xem nhé. " + menuUrl }],
  },
};

const failedSend = {
  ...menuDraft, channel: "MESSENGER", status: "APPROVED", sendStatus: "FAILED",
  advice: { incomingAt: "2026-12-25T01:02:08+07:00", createdAt: "2026-12-25T01:02:20.361+07:00" },
  attemptedAt: "2026-12-25T01:02:25.133+07:00", updatedAt: "2026-12-25T01:02:37.834+07:00",
  sourceSnapshot: {
    ...menuDraft.sourceSnapshot,
    classificationTelemetry: { requestId: "a", task: "community.classify", latencyMs: 932 },
    answerTelemetry: { requestId: "a", task: "knowledge.answer", latencyMs: 2904 },
  },
};

test("Messenger separates model calls, intake, send and the elapsed time to a terminal result", () => {
  const timings = { waitMs: 12361, aiMs: 3836, sendMs: 12701, totalMs: 29834 };
  assert.deepEqual(messengerTiming(failedSend), timings);
  assert.deepEqual(messengerTiming({ ...failedSend, sendStatus: "SENT" }), timings);
  for (const sendStatus of ["PENDING", "SENDING", "UNCERTAIN", "SKIPPED"]) {
    assert.deepEqual(messengerTiming({ ...failedSend, sendStatus }), { ...timings, sendMs: null, totalMs: null });
  }
  for (const patch of [{ adviceKey: "wrong" }, { pageId: "wrong" }, { channel: "COMMENT" },
    { advice: null }, { advice: { ...failedSend.advice, incomingAt: "invalid" } }]) {
    assert.equal(messengerTiming({ ...failedSend, ...patch }), null);
  }
  for (const patch of [{ requestId: "wrong" }, { task: "wrong" }, { latencyMs: -1 }, { latencyMs: null }]) {
    const snapshot = failedSend.sourceSnapshot;
    const answerTelemetry = { ...snapshot.answerTelemetry, ...patch };
    assert.equal(messengerTiming({ ...failedSend, sourceSnapshot: { ...snapshot, answerTelemetry } }).aiMs, null);
  }
  assert.equal(messengerTiming({ ...failedSend, updatedAt: failedSend.advice.incomingAt }).totalMs, null);
});

test("Meta errors retain numeric codes without exposing response text or credentials", () => {
  const error = (sendError) => sendIssue({ ...failedSend, sendError });
  const issue = error("raw-secret (HTTP 400, mã 100, mã phụ 1234)");
  assert.match(issue, /tham số/);
  assert.doesNotMatch(issue, /HTTP|Mã|1234/);
  assert.doesNotMatch(issue, /raw-secret/);
  assert.doesNotMatch(error("https://example.org/?access_token=raw-secret"), /raw-secret/);
  assert.match(error("Ảnh thực đơn không hợp lệ."), /thực đơn/);
  assert.equal(sendIssue({ ...failedSend, sendStatus: "SENT", sendError: "old error" }), null);
});

test("preview approved Messenger caption and photo separately without inferring what was delivered", () => {
  const expected = { url: menuUrl, caption: "Mời bạn xem nhé." };
  for (const inboundText of ["Xin MENU?", "Thực   đơn", "bảng giá", "thuc don quan"]) {
    assert.deepEqual(replyMenu({ ...menuDraft, inboundText }), expected);
    assert.deepEqual(replyMenu({ ...menuDraft, inboundText, channel: "MESSENGER",
      status: "APPROVED", decision: "READY_TO_SEND", sendStatus: "SENT" }), expected);
  }
  assert.deepEqual(replyMenu(failedSend), expected);
  assert.deepEqual(replyMenu({ ...menuDraft, sendStatus: "UNCERTAIN" }), expected);
  assert.equal(replyMenu({ ...menuDraft, channel: "COMMENT" }), null);
  assert.equal(replyMenu({ ...menuDraft, replyText: "Lời dẫn khác " + menuUrl }), null);
  assert.equal(replyMenu({ ...menuDraft, replyText: menuUrl }), null);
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
    "https://invalid.example/ " + menuUrl,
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
test("a private acknowledgement needs a verified suggestion and an open delivery window", () => {
  const request = { ...draft, channel: "MESSENGER", reason: "RISK_REQUIRES_REVIEW",
    suggestionKind: "ACKNOWLEDGEMENT", sourceSnapshot: { pageId: "p", requestId: "a" } };
  assert.equal(explainReview(request).blocked, true);
  const ready = { ...request, sourceSnapshot: { ...request.sourceSnapshot, acknowledgement: "CHECK" } };
  assert.equal(explainReview(ready).blocked, false);
  assert.equal(explainReview({ ...ready, deliveryBlock: "Đã hết thời hạn." }).blocked, true);
  assert.equal(explainReview({ ...ready, pageId: "other" }).blocked, true);
});
test("only a confirmed delivery is presented as sent", () => {
  assert.match(deliveryNotice({ ...draft, sendStatus: "SENT" }).message, /Đã gửi/);
  for (const sendStatus of ["SENDING", "PENDING", null])
    assert.doesNotMatch(deliveryNotice({ ...draft, sendStatus }).message, /Đã gửi/);
  for (const sendStatus of ["UNCERTAIN", "SKIPPED", "FAILED"])
    assert.ok(deliveryNotice({ ...draft, sendStatus }).error);
});

const manual = {
  ...draft, channel: "MESSENGER", suggestionKind: "REVIEW",
  reason: "RISK_REQUIRES_REVIEW", inboundText: "Mình có phản ánh",
  sourceSnapshot: {
    pageId: "p", requestId: "a", reviewDraft: "LISTEN",
    classification: { intent: "COMPLAINT", risk: "HIGH", sentiment: "CRISIS" },
  },
};

test("a personal draft cannot replace a reviewed AI suggestion on a flagged conversation", () => {
  const ready = explainReview(manual);
  assert.equal(ready.blocked, false);
  assert.match(ready.reason, /khiếu nại/);
  assert.equal(explainReview({ ...manual, decision: "NEEDS_HUMAN" }).blocked, true);
  assert.equal(explainReview({ ...manual, replyText: " " }).blocked, true);
  assert.equal(explainReview({ ...manual, sourceSnapshot: { pageId: "p", requestId: "a" } }).blocked, true);
  assert.equal(explainReview({ ...manual, channel: "COMMENT" }).blocked, true);
  for (const patch of [
    { attemptedAt: "2026-12-24T10:00:00Z" }, { sendStatus: "PENDING" }, { pageId: "other" },
    { adviceKey: "wrong" }, { decision: "SKIPPED" }, { sendStatus: "SKIPPED" }, { suggestionKind: null },
  ]) {
    assert.equal(canRequestSuggestion({ ...manual, ...patch }), false);
    assert.equal(explainReview({ ...manual, ...patch }).blocked, true);
  }
});

test("expired Messenger windows only permit drafting while the server offers it", () => {
  for (const suggestionKind of ["REVIEW", "ACKNOWLEDGEMENT", "KNOWLEDGE", null]) {
    const item = { ...manual, suggestionKind, deliveryBlock: "Hết hạn trả lời." };
    assert.equal(canRequestSuggestion(item), suggestionKind !== null);
    assert.equal(explainReview(item).blocked, true);
    assert.equal(explainReview(item).reason, item.deliveryBlock);
  }
});

test("a manual clarification can be reviewed when sources conflict or are missing", () => {
  for (const reason of ["KNOWLEDGE_CONFLICT", "MISSING_APPROVED_SOURCES"]) {
    const item = { ...manual, reason, suggestionKind: "KNOWLEDGE",
      sourceSnapshot: { pageId: "p", requestId: "a", reviewDraft: "CLARIFY" } };
    assert.equal(explainReview(item).blocked, false);
    assert.match(explainReview(item).reason, /nguồn/);
    assert.equal(explainReview({ ...item, sourceSnapshot: null }).blocked, true);
  }
});

test("call notices are distinct from customer requests and the prompt never repeats the name", () => {
  for (const inboundText of ["Cuộc gọi video đã kết thúc.", "Bạn có thể gọi cho Khách A trong 7 ngày tới."]) {
    const item = { ...manual, inboundText };
    assert.equal(isCallNotice(item), true);
    assert.equal(isCallNotice({ ...item, channel: "COMMENT" }), false);
    assert.match(explainReview(item).reason, /thông báo cuộc gọi/);
    assert.doesNotMatch(explainReview(item).reason, /Khách A/);
  }
  assert.equal(isCallNotice({ ...manual, inboundText: "Cuộc gọi video đã kết thúc sao ạ?" }), false);
});
