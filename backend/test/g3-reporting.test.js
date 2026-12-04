import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { summarizeKnowledgeGaps } from "../src/services/knowledgeGapMetrics.js";
import { specialtyReportCsv } from "../src/services/reportCsv.js";

function runNode(file, name, json) {
  const workflow = JSON.parse(readFileSync(new URL(`../../n8n/workflows/${file}`, import.meta.url)));
  const code = workflow.nodes.find(node => node.name === name).parameters.jsCode;
  return new Function("$input", code)({ first: () => ({ json }), all: () => [{ json }] });
}
test("G3 generated aggregation rejects invalid groups and exports safe CSV with null values", () => {
  const snapshot = { pageId: "123", period: { from: "2026-11-01T00:00Z", to: "2026-11-02T00:00Z" }, channel: "COMMENT", capturedAt: "2026-11-02T00:00Z",
    rows: [{ channel: "COMMENT", ruleId: null, reason: "MISSING_APPROVED_SOURCES", count: 3 }] };
  const body = { jobId: "job", entityId: "report", context: snapshot };
  const checked = runNode("bao-05-knowledge-gaps.json", "02 Validate aggregate snapshot", { body })[0].json;
  const result = runNode("bao-05-knowledge-gaps.json", "03 Group rule outcomes and propose draft FAQs", checked)[0].json.result;
  assert.deepEqual(result, summarizeKnowledgeGaps(snapshot));
  assert.equal(result.groups[0].share.percent, 100);
  assert.equal(result.suggestions[0].status, "DRAFT");
  assert.equal(result.suggestions[0].answer, null);
  const merged = summarizeKnowledgeGaps({ ...snapshot, rows: [...snapshot.rows, { ...snapshot.rows[0], ruleId: "another-rule" }] });
  assert.equal(merged.suggestions.length, 1);
  assert.equal(merged.suggestions[0].count, 6);
  assert.throws(() => runNode("bao-05-knowledge-gaps.json", "02 Validate aggregate snapshot", { body: { ...body, context: { ...snapshot, channel: "MESSENGER" } } }));
  assert.equal(summarizeKnowledgeGaps({ ...snapshot, rows: [] }).total, 0);
  const csv = specialtyReportCsv({ kind: "knowledge-gaps", result: { ...result, pageId: "=SUM(1)" } });
  assert.match(csv, /'\=SUM/);
  assert.match(csv, /Asia\/Ho_Chi_Minh/);
});
