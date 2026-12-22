import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import db from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { estimateUsd, hybridUsage, saveAttempt, usageAction } from "../src/services/hybridUsage.js";
import { generateJSON } from "../src/services/hybridAI.js";

const skip = process.env.RUN_DB_TESTS !== "true";
const rate = JSON.stringify({ model: "gemini-served", inputPerMillion: 1, outputPerMillion: 3 });
const tokens = { promptTokenCount: 300, candidatesTokenCount: 100, totalTokenCount: 400 };

test("HUY-AI04 only estimates an exact, fully metered Gemini model", () => {
  assert.equal(estimateUsd("gemini-served", tokens, rate), 0.0006);
  for (const config of ["", "null", "{", "{}", rate.replace("served", "other"), rate.replace(":3", ":-3")])
    assert.equal(estimateUsd("gemini-served", tokens, config), null);
  for (const changes of [{ totalTokenCount: 500 }, { promptTokenCount: "300" }, { candidatesTokenCount: undefined },
    { cachedContentTokenCount: 20 }, { thoughtsTokenCount: 1 }, { toolUsePromptTokenCount: 1 }])
    assert.equal(estimateUsd("gemini-served", { ...tokens, ...changes }, rate), null);
});

test("HUY-AI04 counts attempts once, uses weighted latency and never prices incomplete groups", { skip }, async t => {
  const entityId = randomUUID();
  const to = new Date("2001-01-31T12:00:00Z");
  const from = new Date(to.getTime() - 86400000);
  const event = (ms, changes = {}) => ({
    entityId, action: usageAction, actor: "hybrid-ai", createdAt: new Date(ms),
    detail: JSON.stringify({ model: "bge-m3", provider: "ollama", latencyMs: 10, ...changes }),
  });
  t.after(() => db.auditLog.deleteMany({ where: { entityId } }));
  await db.auditLog.createMany({ data: [
    event(from), event(from), event(from, { attemptedModel: "bge-m3", model: null, errorCode: "LOCAL_BUSY", latencyMs: 40 }),
    event(from, { provider: "gemini", model: "gemini-test", latencyMs: 100, estimatedCostUsd: 0.1, fallbackReason: "LOCAL_TIMEOUT" }),
    event(from, { provider: "gemini", model: "gemini-test", latencyMs: 40, errorCode: "CLOUD_TIMEOUT", fallbackReason: "LOCAL_TIMEOUT" }),
    event(from.getTime() - 1), event(to), { ...event(from), action: "OTHER", detail: "not JSON" },
  ] });
  const report = await hybridUsage(db, "1", to);
  assert.deepEqual(report.totals, { calls: 5, succeeded: 3, failed: 2, fallbacks: 2, avgLatencyMs: 40, estimatedCostUsd: null });
  assert.equal(report.models[0].avgLatencyMs, 20);
  assert.equal(report.models[1].estimatedCostUsd, null);
  assert.deepEqual(report.errors, [{ code: "CLOUD_TIMEOUT", count: 1 }, { code: "LOCAL_BUSY", count: 1 }]);
  assert.deepEqual(report.fallbackReasons, [{ code: "LOCAL_TIMEOUT", count: 2 }]);
  const empty = await hybridUsage(db, "30", new Date("2000-01-01"));
  assert.deepEqual(empty.models, []);
  assert.equal(empty.totals.avgLatencyMs, null);
  assert.equal(empty.totals.estimatedCostUsd, null);
});

test("HUY-AI04 session-only usage sees both recorded attempts, no private payloads or callback accounting", { skip }, async t => {
  const { app } = await import("../src/app.js");
  const token = randomUUID(), id = randomUUID();
  const user = await db.user.create({ data: {
    email: id + "@example.test", name: "Usage test", passwordHash: "disabled", role: "REVIEWER",
    sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 60000) } },
  } });
  const saved = process.env;
  process.env = { ...saved, HYBRID_AI_PROVIDER: "ollama", HYBRID_AI_ALLOW_CLOUD: "true",
    HYBRID_AI_TOKEN: randomBytes(32).toString("hex"), HYBRID_AI_SOCKET: join(tmpdir(), id),
    GEMINI_API_KEY: "test", GEMINI_MODEL: "gemini-test", HYBRID_AI_GEMINI_PRICE: rate };
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    process.env = saved;
    server.close();
    server.closeAllConnections();
    await db.user.delete({ where: { id: user.id } });
    await db.auditLog.deleteMany({ where: { entityId: id } });
  });
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/api/ai/usage";
  const get = (suffix = "") => fetch(url + suffix, { headers: { cookie: "comm_session=" + token } });
  assert.equal((await fetch(url)).status, 401);
  for (const suffix of ["?days=31", "?days=-1", "?days=1&days=7"]) assert.equal((await get(suffix)).status, 400);
  const before = (await (await get()).json()).data;
  assert.equal(before.days, 7);
  const fetchApi = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (target, options) => {
    if (target.startsWith(url)) return fetchApi(target, options);
    return Response.json({ modelVersion: "gemini-served", usageMetadata: tokens,
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"reply":"test-only"}' }] } }] });
  });
  const result = await generateJSON({ requestId: id, task: "knowledge.answer", prompt: "private-prompt",
    schema: { type: "object", properties: {} }, cloudInput: { safeToShare: true, evidence: "SUFFICIENT",
      question: "private-question", excerpts: ["private-excerpt"], sensitive: false, risk: "LOW" } });
  assert.equal(result.needsHuman, true);
  assert.equal(result.attempts.length, 2);
  const audit = await db.auditLog.findMany({ where: { entityId: id, action: usageAction } });
  assert.equal(audit.length, 2);
  assert.doesNotMatch(JSON.stringify(audit), /private-|test-only/);
  const detail = audit.map(a => JSON.parse(a.detail)).find(a => a.provider === "gemini");
  assert.equal(detail.estimatedCostUsd, 0.0006);
  // Ensure the inclusive database millisecond is now behind the exclusive upper bound.
  await new Promise(resolve => setTimeout(resolve, 10));
  const res = await get();
  assert.equal(res.headers.get("cache-control"), "no-store");
  const { data } = await res.json();
  assert.ok(!JSON.stringify(data).includes(id));
  for (const [key, delta] of Object.entries({ calls: 2, failed: 1, succeeded: 1, fallbacks: 1 }))
    assert.equal(data.totals[key] - before.totals[key], delta);
  assert.equal(data.totals.estimatedCostUsd, null);
  assert.ok(data.models.some(m => m.provider === "gemini" && m.model === "gemini-served"));
});

test("HUY-AI04 persistence failure cannot cause a second inference", async t => {
  const saved = process.env;
  process.env = { ...saved, DATABASE_URL: "unused" };
  t.after(() => { process.env = saved; });
  const warn = t.mock.method(console, "warn", () => {});
  const create = t.mock.fn(async () => { throw new Error("db details"); });
  await saveAttempt({ requestId: "test" }, null, { auditLog: { create } });
  assert.equal(create.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(" "), /db details/);
});
