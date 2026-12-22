import test from "node:test";
import assert from "node:assert/strict";
import { measurePair } from "../scripts/measure-answer-pair.mjs";

function mock(change = () => {}) {
  let sent = 0;
  return async (path, body) => {
    if (body) {
      assert.equal(body.channel, "INTERNAL");
      assert.equal(path, "answer");
      sent++;
      return { jobId: String(sent), requestId: "req-" + sent, status: "RUNNING" };
    }
    assert.equal(sent, 2, "Cả hai job phải bắt đầu trước khi kiểm tra callback");
    const requestId = "req-" + path;
    const trace = model => ({ model, requestId, provider: "ollama", status: "SUCCEEDED", latencyMs: 10 });
    const reply = path === "1" ? "Hiên mở cửa từ 7h đến 21h mỗi ngày." : "Quán giữ xe miễn phí.";
    const job = { jobId: path, requestId, status: "SUCCEEDED", receipt: { jobId: path, requestId, status: "SUCCEEDED" },
      answer: { requestId, status: "SUFFICIENT", reply, review: { grounded: true },
        retrieval: { mode: "HYBRID", telemetry: trace("bge-m3") }, telemetry: trace("qwen3:4b-instruct"),
        sources: [{ id: "v", documentId: "d", chunkId: "c", version: 1, excerpt: reply }] } };
    if (path === "2") change(job);
    return job;
  };
}
test("two internal answer jobs overlap and finish with independent traces", async () => {
  const rows = await measurePair(mock(), 0);
  assert.deepEqual(rows.map(r => r.id), ["hours", "parking"]);
  assert.ok(rows.every(r => r.generationMs === 10 && r.embeddingMs === 10));
});
test("the pair cannot pass with a stale callback, failed attempt, wrong source or fallback", async () => {
  for (const change of [
    j => { j.receipt.requestId = "req-1"; },
    j => { j.status = "FAILED"; },
    j => { j.answer.sources[0].excerpt = "khác"; },
    j => { j.answer.telemetry.provider = "gemini"; },
  ]) await assert.rejects(measurePair(mock(change), 0), /xác minh|nguồn|model/);
});
