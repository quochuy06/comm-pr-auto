import { QWEN } from "../src/services/localAI.js";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const corpus = JSON.parse(readFileSync(new URL("../test/fixtures/hybrid-ai/HOANG-AI03.json", import.meta.url)));
const cases = corpus.queries.filter(q => ["hours", "parking"].includes(q.id));
const check = (condition, reason) => { if (!condition) throw new Error(reason); };

function model(trace, id, name) {
  check(trace?.provider === "ollama" && trace.model === name && trace.requestId === id &&
    trace.status === "SUCCEEDED" && !trace.errorCode && !trace.fallbackReason &&
    Number.isFinite(trace.latencyMs) && trace.latencyMs >= 0, "Sai dấu vết model " + name);
  return trace.latencyMs;
}

// The caller must use a test Page containing the two approved, indexed FAQs.
// This endpoint generates internal drafts only. Never print the session or answer.
export async function measurePair(call, pollMs = 250) {
  const start = performance.now();
  async function measure({ id, text, source }) {
    const offset = performance.now() - start;
    let job = await call("answer", { question: text, channel: "INTERNAL" });
    const { jobId, requestId } = job;
    check(jobId && requestId, "Thiếu mã job");
    do {
      if (["QUEUED", "RUNNING"].includes(job.status)) await delay(pollMs);
      job = await call(encodeURIComponent(jobId));
      check(job.jobId === jobId && job.requestId === requestId, "Sai mã callback");
      check(performance.now() - start < 90000, "Quá thời gian đo");
    } while (["QUEUED", "RUNNING"].includes(job.status));
    const answer = job.answer;
    check(job.status === "SUCCEEDED" && job.receipt?.status === "SUCCEEDED" &&
      job.receipt.requestId === requestId && job.receipt.jobId === jobId &&
      answer?.requestId === requestId && answer.status === "SUFFICIENT" &&
      answer.review?.grounded && !answer.errorCode && answer.retrieval?.mode === "HYBRID",
      "Chưa xác minh được câu trả lời " + id);
    const citation = answer.sources?.[0];
    check(answer.reply === corpus[source].answer && answer.sources?.length === 1 &&
      citation?.id && citation.documentId && citation.chunkId && citation.version > 0 &&
      citation.excerpt?.includes(answer.reply), "Sai nguồn " + id);
    return { id, jobId, requestId, offsetMs: Math.round(offset), elapsedMs: Math.round(performance.now() - start - offset),
      embeddingMs: model(answer.retrieval.telemetry, requestId, "bge-m3"),
      generationMs: model(answer.telemetry, requestId, QWEN) };
  }
  const rows = await Promise.allSettled(cases.map(measure));
  const failed = rows.find(r => r.status === "rejected");
  if (failed) throw failed.reason;
  const pair = rows.map(r => r.value);
  check(pair.length === 2 && pair[0].jobId !== pair[1].jobId && pair[0].requestId !== pair[1].requestId,
    "Lặp mã giữa hai câu");
  return pair;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const token = process.env.DEMO_SESSION;
  const origin = new URL(process.env.DEMO_ORIGIN || "http://127.0.0.1:5000");
  check(origin.protocol === "http:" && origin.hostname === "127.0.0.1" && !origin.username && !origin.password &&
    /^[0-9a-f]{64}$/i.test(token || ""), "Cần API loopback và phiên thử hợp lệ");
  const signal = AbortSignal.timeout(90000);
  const pair = await measurePair(async (path, body) => {
    const res = await fetch(origin.origin + "/api/knowledge/jobs/" + path, {
      method: body ? "POST" : "GET", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Cookie: "comm_session=" + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    check(res.ok, "HTTP " + res.status);
    return (await res.json()).data;
  });
  console.log(JSON.stringify(pair, null, 2));
}
