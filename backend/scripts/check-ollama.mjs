// Local smoke test with synthetic Vietnamese text. Never forward workspace data.
import assert from "node:assert/strict";
const base = new URL(process.env.OLLAMA_HOST || "http://127.0.0.1:11434");
assert.equal(base.protocol, "http:");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname));
const question = "Tối thứ Bảy 8 giờ ghé Hiên còn mở không ạ?";
const excerpt = "Hiên mở cửa từ 7h đến 21h mỗi ngày.";
async function measure(path, input) {
  const started = performance.now();
  const response = await fetch(new URL(path, base), {
    method: "POST", headers: { "Content-Type": "application/json" },
    redirect: "error", signal: AbortSignal.timeout(15000), body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Ollama HTTP " + response.status);
  const data = await response.json();
  const latencyMs = Math.round(performance.now() - started);
  assert.equal(data.model, input.model);
  return { data, latencyMs };
}
const embed = await measure("/api/embed", {
  model: "bge-m3", input: [excerpt, question], truncate: false,
});
assert.equal(embed.data.embeddings.length, 2);
for (const vector of embed.data.embeddings) {
  assert.equal(vector.length, 1024);
  assert.ok(vector.every(Number.isFinite) && vector.some(n => n !== 0));
}
console.log({ model: embed.data.model, dimensions: 1024, latencyMs: embed.latencyMs });
const answer = await measure("/api/generate", {
  model: "qwen3:4b-instruct", stream: false,
  options: { temperature: 0, num_ctx: 4096, num_predict: 80 },
  prompt: "Trả lời ngắn bằng tiếng Việt, chỉ dùng nguồn sau. Nêu giờ đóng cửa. Nếu thiếu thông tin, trả CHUYEN_NGUOI_DUYET.\nNguồn: " + excerpt + "\nKhách: " + question,
});
assert.equal(answer.data.done, true);
assert.equal(answer.data.done_reason, "stop");
// This is a smoke check for the known C01 closing time, not a quality score.
assert.match(answer.data.response, /(?:^|[^0-9])(?:21\s*(?:h|giờ|:00)|9\s*(?:h|giờ)\s*tối)/iu,
  "Câu trả lời thiếu giờ đóng cửa 21h của FAQ mẫu.");
console.log({ model: answer.data.model, latencyMs: answer.latencyMs, reply: answer.data.response });
