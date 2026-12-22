import test from "node:test";
import assert from "node:assert/strict";
import { cost, latency, providerCalls } from "../src/app/settings/ai/metrics.ts";

test("include embedding, generation and fallback separately", () => {
  const models = [
    { provider: "ollama", model: "bge-m3", calls: 3 },
    { provider: "ollama", model: "qwen3:4b-instruct", calls: 2 },
    { provider: "gemini", model: "gemini-test", calls: 1, fallbacks: 1 },
  ];
  assert.deepEqual(providerCalls(models), { ollama: 5, gemini: 1 });
  assert.deepEqual(providerCalls([]), { ollama: 0, gemini: 0 });
});

test("missing or tiny costs never round to a free inference", () => {
  assert.equal(cost(null), "Chưa đủ dữ liệu");
  assert.equal(cost(0.0000002), "< 0,000001 USD");
  assert.equal(cost(0.000126), "0,000126 USD");
  assert.equal(latency(null), "Chưa đo");
  assert.equal(latency(0), "0 ms");
});
