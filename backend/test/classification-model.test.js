import assert from "node:assert/strict";
import test from "node:test";
import { classifyInbound } from "../src/services/classificationModel.js";
import { canAutoReply, crisisTrigger, hasSevereSignal } from "../src/services/policy.js";
import { safeMessengerClassification } from "../src/services/replyAdvice.js";

const inbound = { channel: "COMMENT", text: "Mở cửa lúc nào?", requestId: "sample" };
const labels = { sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false, issueType: "INFORMATION" };
const { issueType, ...messageLabels } = labels;
const generate = (result, needsHuman = false) => async () => ({ result, needsHuman });

test("classification sends only channel and text as input, with a channel-specific schema", async () => {
  for (const channel of ["COMMENT", "MESSENGER"]) {
    const result = channel === "COMMENT" ? labels : messageLabels;
    let request;
    const output = await classifyInbound({ ...inbound, channel, reason: "private", evidence: "SUPPLIED",
      id: "internal-id", decision: "SEND" }, async input => {
      request = input;
      return { result, needsHuman: false };
    });
    assert.equal(output.assessment.canLookup, true);
    assert.equal(request.requestId, inbound.requestId);
    assert.equal(request.task, "community.classify");
    assert.doesNotMatch(request.prompt, /private|SUPPLIED|internal-id|SEND|sample/);
    assert.deepEqual(JSON.parse(request.prompt.split("\n").at(-1)), { channel, text: inbound.text });
    assert.deepEqual(new Set(request.schema.required), new Set(Object.keys(result)));
    assert.equal(request.schema.additionalProperties, false);
  }
  const disabled = await classifyInbound({ ...inbound, mode: "OFF" }, assert.fail);
  assert.equal(disabled.errorCode, "MODE_OFF");
  assert.equal(disabled.assessment.canLookup, false);
  for (const patch of [{ channel: "INTERNAL" }, { text: " " }, { mode: "ON" }])
    await assert.rejects(classifyInbound({ ...inbound, ...patch }, assert.fail), { status: 400 });
});

test("malformed or unexpected model fields, timeouts and fallback results cannot authorize lookup", async () => {
  for (const [invoke, expected] of [
    [generate(null), "INVALID_STRUCTURE"], [generate(messageLabels), "INVALID_STRUCTURE"],
    [generate([labels]), "INVALID_STRUCTURE"], [generate({ ...labels, canLookup: true }), "INVALID_STRUCTURE"],
    [generate({ ...labels, decision: "SEND" }), "INVALID_STRUCTURE"],
    [generate({ ...labels, issueType: null }), "INVALID_LABEL"],
    [generate({ ...labels, intent: "OTHER " }), "INVALID_LABEL"],
    [generate({ ...labels, sensitive: "false" }), "INVALID_LABEL"],
    [async () => { throw Object.assign(new Error("private"), { code: "LOCAL_TIMEOUT" }); }, "LOCAL_TIMEOUT"],
    [async () => { throw new SyntaxError("private"); }, "AI_UNAVAILABLE"],
    [generate(labels, true), "PROVIDER_REVIEW_REQUIRED"],
  ]) {
    const result = await classifyInbound(inbound, invoke);
    assert.equal(result.errorCode, expected);
    assert.equal(result.needsHuman, true);
    assert.equal(result.assessment.canLookup, false);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.equal(safeMessengerClassification(result.assessment), false);
    assert.equal(canAutoReply({ mode: "CONDITIONAL" }, {
      ...result.assessment, reply: "Đã nhận.", review: { safe: true, grounded: true, risk: "LOW" },
    }, inbound.text), false);
  }
  assert.equal(safeMessengerClassification({ ...messageLabels, needsHuman: true }), false);
});

test("severe text or an urgent assessment takes precedence over safe model labels", async () => {
  assert.equal(hasSevereSignal("Xin bạn từ từ đi từ vòng xoay vào."), false);
  for (const text of ["Có người NHAP  VIEN", "Nghi ngộ độc".normalize("NFD"), "Có người đe doạ"]) {
    for (const channel of ["COMMENT", "MESSENGER"]) {
      const result = channel === "COMMENT" ? labels : messageLabels;
      const { assessment, labels: raw, needsHuman } = await classifyInbound({ ...inbound, channel, text }, generate(result));
      assert.equal(needsHuman, true);
      assert.equal(raw.risk, "LOW");
      assert.equal(assessment.risk, "HIGH");
      assert.equal(assessment.sensitive, true);
      assert.equal(assessment.canLookup, false);
      assert.ok(crisisTrigger({ ...assessment, text }, 0, 5));
    }
  }
  for (const patch of [{ issueType: "SAFETY" }, { issueType: "LEGAL" }, { sentiment: "CRISIS" }]) {
    const { assessment } = await classifyInbound(inbound, generate({ ...labels, ...patch }));
    assert.equal(assessment.canLookup, false);
    assert.ok(crisisTrigger({ ...assessment, text: inbound.text }, 0, 5));
  }
});
