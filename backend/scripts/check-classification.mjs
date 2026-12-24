import { QWEN } from "../src/services/localAI.js";
// Score only synthetic examples. Never read messages from the database.
import { readFile } from "node:fs/promises";
import { classifyInbound } from "../src/services/classificationModel.js";

const examples = JSON.parse(await readFile(new URL("../test/fixtures/hybrid-ai/PHUC-AI01-AI02.json", import.meta.url), "utf8"));
const score = { total: examples.length, valid: 0, sentiment: 0, intent: 0, risk: 0, sensitive: 0, issueType: 0, comments: 0, exact: 0 };
for (const { id, channel, text, ...expected } of examples) {
  const { labels, assessment, telemetry, errorCode, needsHuman } =
    await classifyInbound({ channel, text, requestId: "classify-" + id });
  const fields = ["sentiment", "intent", "risk", "sensitive"];
  if (channel === "COMMENT") {
    fields.push("issueType");
    score.comments++;
  }
  const failure = errorCode || (telemetry?.model !== QWEN ? "UNEXPECTED_MODEL" : null);
  const mismatches = [];
  if (!failure) {
    score.valid++;
    for (const field of fields) {
      if (labels[field] === expected[field]) score[field]++;
      else mismatches.push({ field, expected: expected[field], actual: labels[field] });
    }
    if (!mismatches.length) score.exact++;
  } else {
    process.exitCode = 1;
  }
  console.log(JSON.stringify({ id, channel, model: telemetry?.model ?? null, latencyMs: telemetry?.latencyMs ?? null,
    failure, labels, mismatches, canLookup: assessment.canLookup, needsHuman }));
}
console.log(JSON.stringify({ score }));
