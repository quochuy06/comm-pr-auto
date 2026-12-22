// BAO-AI06. Local, disposable UI fixtures only. No application worker is started.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { newToken, tokenHash } from "../src/lib/security.js";
import { usageAction } from "../src/services/hybridUsage.js";

const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.BAO_DISPOSABLE_UI, "yes");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
assert.ok(["/bao", "/commpr_bao_demo"].includes(url.pathname));
assert.ok(url.searchParams.getAll("host").every(host => host.startsWith("/")));
assert.equal((await db.$queryRaw`SELECT current_database() AS db`)[0].db, url.pathname.slice(1));
assert.ok(!process.env.FACEBOOK_PAGE_ACCESS_TOKEN && !process.env.GEMINI_API_KEY);

const dir = mkdtempSync(join(tmpdir(), "bao-ai06-"));
const roles = ["ADMIN", "REVIEWER", "EDITOR"];
const ids = [];
const pageId = "default";
const now = new Date();
const questions = [
  ["COMMENT", "SEMI_AUTO", "Thứ Bảy quán mở cửa lúc mấy giờ?"],
  ["MESSENGER", "AUTO", "Mua 10 ly có được giảm giá không?"],
];

// Only insert into an empty demo database, and only delete records created by this process.
const rows = await db.$transaction(async tx => {
  for (const table of ["user", "adviceInbound", "replyDecision", "auditLog"])
    assert.equal(await tx[table].count(), 0, "Expected a fresh demo database");
  for (const role of roles) {
    const user = await tx.user.create({ data: {
      name: "Demo · Giả lập", role, email: role.toLowerCase() + "@example.test", passwordHash: "disabled",
    } });
    ids.push(user.id);
    const token = newToken();
    await tx.session.create({ data: { tokenHash: tokenHash(token), userId: user.id, expiresAt: new Date(Date.now() + 900000) } });
    writeFileSync(join(dir, role + ".json"), JSON.stringify({ origins: [], cookies: [{
      name: "comm_session", value: token, domain: "127.0.0.1", path: "/",
      httpOnly: true, secure: false, sameSite: "Lax", expires: -1,
    }] }), { mode: 0o600 });
  }
  const decisions = [];
  for (const [channel, mode, text] of questions) {
    const ok = channel === "COMMENT";
    const id = ok ? "demo-cau-01" : "demo-tin-02";
    await tx.adviceInbound.create({ data: {
      id, pageId, channel, mode, text, remoteId: id, incomingAt: now, configVersion: 1, stage: "DONE",
    } });
    await tx.replyDecision.create({ data: {
      pageId, adviceKey: id, inboundId: id, inboundText: text, mode, channel,
      decision: ok ? "PENDING_APPROVAL" : "NEEDS_HUMAN",
      reason: ok ? "MODE_REQUIRES_REVIEW" : "AI_NOT_PASSED",
      replyText: ok ? "Hiên mở cửa từ 7h đến 21h mỗi ngày." : null,
      sourceSnapshot: ok ? {
        requestId: id, pageId,
        classification: { sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false },
        sources: [{ pageId, id: "demo-faq-v2", version: 2, title: "Giờ mở cửa của Hiên",
          locator: "FAQ 01", excerpt: "Hiên mở cửa từ 7h đến 21h mỗi ngày." }],
      } : {
        requestId: id, pageId,
        classificationTelemetry: { requestId: id, task: "community.classify", provider: "ollama", errorCode: "LOCAL_TIMEOUT" },
      },
    } });
    decisions.push(id);
  }
  const logs = [];
  for (const [provider, model, latencyMs, errorCode, fallbackReason] of [
    ["ollama", "bge-m3", 150, null, null],
    ["ollama", "qwen3:4b-instruct", 1050, null, null],
    ["ollama", "qwen3:4b-instruct", 15000, "LOCAL_TIMEOUT", null],
    ["gemini", "gemini-simulated", 800, null, "LOCAL_TIMEOUT"],
  ]) {
    const record = await tx.auditLog.create({ data: {
      actor: "hybrid-ai", action: usageAction, entityId: randomUUID(),
      detail: JSON.stringify({ provider, model, latencyMs, errorCode, fallbackReason, estimatedCostUsd: null }),
    } });
    logs.push(record.id);
  }
  return { decisions, logs };
}).catch(async error => {
  rmSync(dir, { recursive: true, force: true });
  await db.$disconnect();
  throw error;
});

process.env.HYBRID_AI_TOKEN = newToken();
process.env.HYBRID_AI_SOCKET = join(dir, "disconnected.sock");
process.env.HYBRID_AI_ALLOW_CLOUD = "false";
process.env.HYBRID_AI_PROVIDER = "ollama";
const server = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
  if (req.method !== "GET" || !["/api/auth/me", "/api/reply-decisions", "/api/ai/status", "/api/ai/usage"].includes(pathname)) {
    res.writeHead(403).end();
    return;
  }
  if (pathname === "/api/reply-decisions") {
    if (searchParams.get("status") === "APPROVED") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, message: "Giả lập lỗi tải danh sách. Vui lòng thử lại." }));
      return;
    }
    if (searchParams.get("status") === "REJECTED") {
      setTimeout(() => app(req, res), 4000);
      return;
    }
  }
  app(req, res);
});

async function close() {
  server.close();
  rmSync(dir, { recursive: true, force: true });
  await db.$transaction([
    db.replyDecision.deleteMany({ where: { adviceKey: { in: rows.decisions } } }),
    db.adviceInbound.deleteMany({ where: { id: { in: rows.decisions } } }),
    db.auditLog.deleteMany({ where: { id: { in: rows.logs } } }),
    db.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
  await db.$disconnect();
}
server.on("error", async error => { await close(); throw error; });
server.listen(29524, "127.0.0.1", () => console.log("READY " + dir));
process.once("SIGTERM", close);
process.once("SIGINT", close);
