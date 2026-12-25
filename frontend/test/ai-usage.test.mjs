import test from "node:test";
import assert from "node:assert/strict";
import {
  aiFailureReason,
  cost,
  latency,
  modelPurpose,
  providerCalls,
} from "../src/app/settings/ai/metrics.ts";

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

test("model labels describe the task without infrastructure identifiers", () => {
  assert.equal(modelPurpose("bge-m3"), "Tìm kiếm tri thức");
  assert.equal(modelPurpose("qwen3:4b-instruct"), "Phân loại và soạn phản hồi");
  assert.equal(modelPurpose("other:model"), "Mô hình khác");
});

test("status, error counts and fallbacks share readable reasons", () => {
  assert.equal(aiFailureReason("LOCAL_TIMEOUT"), "Quá thời gian chờ phản hồi");
  assert.equal(
    aiFailureReason("LOCAL_UNAVAILABLE"),
    "Không kết nối được dịch vụ AI",
  );
  assert.match(aiFailureReason("CLOUD_TIMEOUT"), /Gemini/);
  assert.equal(aiFailureReason("UNRECOGNIZED_CODE"), "Lỗi khác");
  assert.equal(aiFailureReason("UNKNOWN", "Chưa xác minh"), "Chưa xác minh");
});
