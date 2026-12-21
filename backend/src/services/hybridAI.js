import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { BGE, QWEN, bridgeToken, port, validGeneration, validInputs, aiError } from "./localAI.js";
export { EMBEDDING_REVISION } from "./localAI.js";

function timeout() {
  const configured = Number(process.env.HYBRID_AI_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0 && configured <= 15000 ? configured : 15000;
}
const errors = new Set(["LOCAL_UNAUTHORIZED", "LOCAL_BUSY", "LOCAL_MODEL_MISSING", "LOCAL_TIMEOUT",
  "LOCAL_UNAVAILABLE", "LOCAL_INFERENCE_ERROR", "LOCAL_INVALID_RESPONSE", "LOCAL_INVALID_REQUEST"]);
const cloudEnabled = () => false;
const provider = () => "ollama";

export function localConfigured() {
  try { bridgeToken(); return true; } catch { return false; }
}

// TCP is loopback-only. The VPS can instead use an SSH-forwarded Unix socket.
function localRequest(path, data, timeoutMs) {
  const token = bridgeToken();
  const socketPath = process.env.HYBRID_AI_SOCKET;
  if (socketPath && !socketPath.startsWith("/")) throw aiError("LOCAL_NOT_CONFIGURED");
  const address = socketPath ? { socketPath } : { host: "127.0.0.1", port: port(process.env.HYBRID_AI_PORT) };
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const fail = () => reject(aiError(signal.aborted ? "LOCAL_TIMEOUT" : "LOCAL_UNAVAILABLE"));
    const req = request({ ...address, method: data ? "POST" : "GET", path, signal, agent: false,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" } }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("error", fail);
      res.on("data", part => {
        body += part;
        if (body.length > 1000000) {
          reject(aiError("LOCAL_INVALID_RESPONSE"));
          res.destroy();
        }
      });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body);
          if (res.statusCode !== 200) return reject(aiError(errors.has(parsed?.code) ? parsed.code : "LOCAL_INVALID_RESPONSE"));
          if (!parsed || typeof parsed !== "object") return reject(aiError("LOCAL_INVALID_RESPONSE"));
          resolve(parsed);
        } catch { reject(aiError("LOCAL_INVALID_RESPONSE")); }
      });
    });
    req.on("error", fail);
    req.end(data ? JSON.stringify(data) : undefined);
  });
}

// Waiting for a free slot counts against the deadline. Expired work is never sent.
let tail = Promise.resolve();
let pending = 0;
async function localInference(path, data, timeoutMs) {
  if (pending >= 8) throw aiError("LOCAL_BUSY");
  pending++;
  const deadline = performance.now() + timeoutMs;
  const work = tail.then(() => {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) throw aiError("LOCAL_TIMEOUT");
    return localRequest(path, data, remaining);
  });
  tail = work.catch(() => {}).finally(() => pending--);
  return work;
}

export async function modelStatus() {
  const start = performance.now();
  let errorCode = null;
  let models = [QWEN, BGE].map(name => ({ name, ready: false }));
  try {
    const inventory = await localRequest("/status", null, 3000);
    models = models.map(({ name }) => {
      const ready = inventory.models?.find(m => m.name === name)?.ready;
      if (typeof ready !== "boolean") throw aiError("LOCAL_INVALID_RESPONSE");
      return { name, ready };
    });
    if (models.some(m => !m.ready)) errorCode = "LOCAL_MODEL_MISSING";
  } catch (error) {
    errorCode = error.needsHuman ? error.code : "LOCAL_INVALID_RESPONSE";
  }
  return { provider: provider(), allowCloud: cloudEnabled(), timeoutMs: timeout(),
    latencyMs: Math.round(performance.now() - start), models, errorCode };
}

function record(attempts, requestId, task, target, attemptedModel, start, model, errorCode = null) {
  const entry = { requestId, task, provider: target, attemptedModel, model,
    latencyMs: Math.round(performance.now() - start), errorCode };
  if (attempts.length) entry.fallbackReason = attempts[0].errorCode;
  attempts.push(entry);
  if (process.env.HYBRID_AI_LOG === "true") console.info(JSON.stringify({ event: "hybrid-ai", ...entry }));
  return entry;
}

export async function embedTexts(texts) {
  if (!validInputs(texts)) throw aiError("LOCAL_INVALID_REQUEST");
  const start = performance.now(), requestId = randomUUID();
  let code = null;
  try {
    const { model, embeddings } = await localInference("/embed", { texts: texts.map(s => s.normalize("NFC")) }, timeout());
    if (model !== BGE || !Array.isArray(embeddings) || embeddings.length !== texts.length ||
        !embeddings.every(v => Array.isArray(v) && v.length === 1024 &&
          v.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n))) && v.some(n => Math.fround(n) !== 0)))
      throw aiError("LOCAL_INVALID_RESPONSE");
    return embeddings;
  } catch (error) {
    code = error.needsHuman ? error.code : "LOCAL_UNAVAILABLE";
    throw aiError(code);
  } finally {
    record([], requestId, "knowledge.embed", "ollama", BGE, start, code ? null : BGE, code);
  }
}

function parseResult(text, target) {
  try {
    const result = JSON.parse(text);
    if (result && typeof result === "object" && !Array.isArray(result)) return result;
  } catch { /* Never log model output or forward malformed JSON. */ }
  throw aiError(target + "_INVALID_RESPONSE");
}

export async function generateJSON({ task, prompt, schema, requestId = randomUUID(), mode = "SEMI_AUTO" }) {
  if (!["community.classify", "knowledge.answer"].includes(task) || !["SEMI_AUTO", "AUTO"].includes(mode) ||
      typeof requestId !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(requestId) || !validGeneration({ prompt, schema }))
    throw aiError("AI_POLICY_BLOCKED");
  const attempts = [];
  const start = performance.now();
  try {
    const data = await localInference("/generate", { prompt, schema }, timeout());
    if (data.model !== QWEN) throw aiError("LOCAL_INVALID_RESPONSE");
    const result = parseResult(data.response, "LOCAL");
    if (task === "knowledge.answer" && (Object.keys(result).length !== 1 || typeof result.reply !== "string" || !result.reply.trim()))
      throw aiError("LOCAL_INVALID_RESPONSE");
    const telemetry = record(attempts, requestId, task, "ollama", QWEN, start, data.model);
    return { result, attempts, telemetry, needsHuman: false };
  } catch (error) {
    const code = error.needsHuman ? error.code : "LOCAL_UNAVAILABLE";
    const telemetry = record(attempts, requestId, task, "ollama", QWEN, start, null, code);
    throw Object.assign(aiError(code), { attempts, telemetry });
  }
}
