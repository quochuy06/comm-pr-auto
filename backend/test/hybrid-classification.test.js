import { normalizeClassification } from "../src/services/hybridClassification.js";
import { recordMessengerClassification, routeAdvice } from "../src/services/replyAdvice.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crisisTrigger } from "../src/services/policy.js";

const fixture = name => JSON.parse(readFileSync(new URL("./fixtures/hybrid-ai/" + name + ".json", import.meta.url), "utf8"));
const cases = fixture("PHUC-AI01-AI02");
test("PHUC-AI01/02: six examples per channel, separate risk, intent and source gates", () => {
  assert.equal(cases.length, 12);
  assert.equal(new Set(cases.map(c => c.id)).size, 12);
  for (const channel of ["COMMENT", "MESSENGER"]) {
    const rows = cases.filter(c => c.channel === channel);
    assert.equal(rows.length, 6);
    assert.deepEqual(new Set(rows.map(c => c.sentiment)), new Set(["POSITIVE", "NEUTRAL", "NEGATIVE", "CRISIS"]));
    assert.deepEqual(new Set(rows.map(c => c.intent)), new Set(["INFORMATION", "PURCHASE", "COMPLAINT", "OTHER"]));
    for (const c of rows) {
      assert.ok(c.text.trim() && c.reason.trim(), c.id);
      assert.ok(["LOW", "MEDIUM", "HIGH"].includes(c.risk));
      assert.equal(typeof c.sensitive, "boolean");
      assert.ok(["SUFFICIENT", "INSUFFICIENT", "CONFLICT", "NOT_REQUIRED"].includes(c.evidence));
      if (c.sentiment === "CRISIS") {
        assert.ok(crisisTrigger(c, 0, 5));
        assert.equal(c.risk, "HIGH");
        assert.equal(c.sensitive, true);
      }
      const result = normalizeClassification(c, c);
      for (const key of ["sentiment", "intent", "risk", "sensitive"])
        assert.equal(result[key], c[key], c.id);
      if (channel === "MESSENGER")
        assert.equal(result.messengerIntent, c.intent === "INFORMATION" ? "INFORMATION" : "OTHER");
      const canDraft = result.canLookup && c.evidence === "SUFFICIENT" ||
        result.issueType === "COMPLIMENT" && result.risk === "LOW" && !result.sensitive && c.id === "C02";
      assert.equal(c.decision, canDraft ? "PENDING_APPROVAL" : "NEEDS_HUMAN", c.id);
    }
  }
});

test("invalid labels cannot degrade to LOW or INFORMATION, and model actions are ignored", () => {
  const row = cases.find(c => c.id === "M01");
  for (const patch of [{ risk: null }, { sensitive: "false" }, { intent: "ORDER" }, { sentiment: "OK" }])
    assert.throws(() => normalizeClassification(row, { ...row, ...patch }), { status: 400 });
  const result = normalizeClassification(row, { ...row, decision: "SEND", canLookup: false });
  assert.equal(result.canLookup, true);
  assert.equal(result.decision, undefined);
  for (const channel of ["COMMENT", "MESSENGER"]) {
    const labels = { ...row, issueType: "INFORMATION" };
    const danger = normalizeClassification({ channel, text: "Có người nhập viện" }, labels);
    assert.equal(danger.canLookup, false);
    assert.equal(danger.risk, "HIGH");
    assert.equal(normalizeClassification({ channel, text: "Không hài lòng" },
      { ...labels, intent: "COMPLAINT" }).canLookup, false);
    assert.equal(normalizeClassification({ channel, text: "Buồn quá" },
      { ...labels, sentiment: "NEGATIVE" }).canLookup, false);
  }
});

async function checkMessengerRoute(assessment, allowed) {
  const inbound = { id: "m1", channel: "MESSENGER", text: "Giờ mở cửa?", stage: "CLASSIFY",
    mode: "AUTO", configVersion: 1, pageId: "demo" };
  const db = {
    $transaction: run => run(db),
    $queryRaw: async () => [],
    adviceInbound: {
      updateMany: async ({ where, data }) => {
        assert.deepEqual(where, { id: inbound.id, channel: "MESSENGER", stage: "CLASSIFY" });
        Object.assign(inbound, data);
      },
      findUnique: async () => inbound,
      update: async ({ data }) => Object.assign(inbound, data),
    },
    automationChannel: { findUnique: async () => ({ mode: "AUTO", version: 1 }) },
  };
  await recordMessengerClassification(db, inbound.id, assessment);
  assert.equal(inbound.stage, "ROUTE");
  assert.equal(inbound.route.messengerSafe, allowed);
  if (!allowed) {
    await routeAdvice(db, inbound.id, assert.fail);
    assert.equal(inbound.stage, "REVIEW");
    assert.deepEqual(inbound.route, { safe: false, reason: "HUMAN_REVIEW_REQUIRED" });
    assert.equal(inbound.answerJobId, undefined);
  }
}

test("Messenger routing respects normalized sentiment and lookup vetoes, even in AUTO", async () => {
  const row = cases.find(c => c.id === "M01");
  for (const sentiment of ["POSITIVE", "NEUTRAL", "NEGATIVE", "CRISIS"]) {
    const assessment = normalizeClassification(row, { ...row, sentiment });
    const allowed = sentiment === "POSITIVE" || sentiment === "NEUTRAL";
    assert.equal(assessment.canLookup, allowed);
    await checkMessengerRoute(assessment, allowed);
  }
  const safe = normalizeClassification(row, row);
  for (const patch of [{ canLookup: false }, { canLookup: "true" }, { messengerIntent: "OTHER" },
    { sentiment: "NEGATIVE" }, { sentiment: "CRISIS" }, { sentiment: null }, { sentiment: "UNKNOWN" },
    { risk: "MEDIUM" }, { sensitive: true }, { intent: "PURCHASE" }])
    await checkMessengerRoute({ ...safe, ...patch }, false);
});

test("legacy Messenger classification stays compatible and rejects malformed labels", async () => {
  const old = { intent: "INFORMATION", risk: "LOW", sensitive: false };
  await checkMessengerRoute(old, true);
  for (const assessment of [null, {}, { ...old, intent: "OTHER" }, { ...old, sensitive: "false" },
    { ...old, canLookup: true }, { ...old, sentiment: "NEGATIVE" }, { ...old, messengerIntent: "INFORMATION" }])
    await checkMessengerRoute(assessment, false);
});
