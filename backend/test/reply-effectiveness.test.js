import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { hashPassword, tokenHash } from "../src/lib/security.js";
import { captureReplyEffectiveness, replyEffectivenessKind } from "../src/services/replyEffectiveness.js";
import { summarizeReplyEffectiveness } from "../src/services/replyEffectivenessMetrics.js";

const workflow = JSON.parse(readFileSync(new URL("../../n8n/workflows/bao-04-reply-effectiveness.json", import.meta.url), "utf8"));
const period = { from: "2026-10-31T17:00:00.000Z", to: "2026-11-01T17:00:00.000Z" };
const start = Date.parse(period.from);
function runCode(name, json) {
  const node = workflow.nodes.find(node => node.name === name);
  return new Function("$input", node.parameters.jsCode)({ first: () => ({ json }) })[0].json;
}
function runGeneratedNodes(body) {
  return runCode("03 Calculate rates and durations", runCode("02 Validate snapshot", { body }));
}

test("BAO-WF04 generated workflow validates snapshots, handles zero samples and uses weighted reply times", () => {
  assert.equal(workflow.nodes[0].parameters.authentication, "headerAuth");
  const persistence = workflow.nodes.at(-1);
  assert.equal(persistence.credentials.httpHeaderAuth.id, "comm-pr-callback");
  assert.match(persistence.parameters.url, /reply-effectiveness-reports\/callback$/);
  const context = { pageId: "test-page", channel: "ALL", period, capturedAt: period.to, rows: [
    { channel: "COMMENT", mode: "AUTO", outcome: "SENT_AUTO", count: 2, responseSamples: 2, responseMs: 900 },
    { channel: "MESSENGER", mode: "SEMI_AUTO", outcome: "SENT_REVIEWED", count: 1, responseSamples: 1, responseMs: 1500 },
  ] };
  const body = { jobId: "job", entityId: "report", context };
  const computed = runGeneratedNodes(body);
  assert.deepEqual(computed, { jobId: "job", entityId: "report", result: summarizeReplyEffectiveness(context) });
  assert.equal(computed.result.overall.responseTime.averageSeconds, 0.8);
  assert.equal(computed.result.overall.automaticShareOfSent.percent, 66.67);
  assert.deepEqual(computed.result.channels[0].modes[0].deliveryRate, { numerator: 0, denominator: 0, percent: null });
  assert.equal(computed.result.channels[0].modes[0].responseTime.averageSeconds, null);
  assert.throws(() => runGeneratedNodes({ ...body, context: { ...context, rows: [context.rows[0], context.rows[0]] } }), /trùng/);
});

test("BAO-WF04 API: Page-scoped snapshots, G2 outcomes, callback replay and retry", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  const page = "9979760101";
  const otherPage = "9979760102";
  const secret = randomUUID();
  const fixtureIds = [];
  const reportIds = [];
  const userIds = [];
  const handlers = [];
  const env = {
    FACEBOOK_PAGE_ID: page, FACEBOOK_PAGE_ACCESS_TOKEN: "synthetic-test-token",
    FACEBOOK_GRAPH_API_VERSION: "v25.0", N8N_CALLBACK_SECRET: secret,
  };
  const previous = Object.fromEntries([...Object.keys(env), "N8N_BASE_URL"].map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let backend;
  let n8n;
  let callbackFailure;
  let corruptResult = true;
  const receivedPayloads = [];
  const callbackStatuses = [];

  try {
    async function fixture({ pageId = page, channel = "COMMENT", mode = "AUTO", incoming = 0, decision, sendStatus, status, attempt, reviewed }) {
      const id = randomUUID();
      const row = { id, pageId, channel, mode, remoteId: randomUUID(), configVersion: 1,
        incomingAt: new Date(start + incoming), text: "private-inbound-content" };
      await db.adviceInbound.create({ data: row });
      fixtureIds.push(id);
      if (decision) await db.replyDecision.create({ data: {
        adviceKey: id, pageId, channel, mode, decision, status, sendStatus, inboundId: row.remoteId,
        inboundText: row.text, replyText: "private-reply-content",
        attemptedAt: attempt === undefined ? undefined : new Date(start + attempt),
        reviewedAt: reviewed ? new Date(start + 1000) : undefined,
      } });
    }
    await fixture({ decision: "READY_TO_SEND", sendStatus: "SENT", attempt: 3000 });
    await fixture({ mode: "SEMI_AUTO", channel: "MESSENGER", decision: "PENDING_APPROVAL", sendStatus: "SENT", attempt: 4000, reviewed: true });
    await fixture({ incoming: 1000, decision: "READY_TO_SEND", sendStatus: "SENT", attempt: 999 });
    await fixture({ decision: "READY_TO_SEND", sendStatus: "FAILED" });
    await fixture({ decision: "READY_TO_SEND", sendStatus: "UNCERTAIN" });
    await fixture({ mode: "SEMI_AUTO", channel: "MESSENGER", decision: "NEEDS_HUMAN" });
    await fixture({ mode: "SEMI_AUTO", channel: "MESSENGER", decision: "PENDING_APPROVAL" });
    await fixture({ mode: "SEMI_AUTO", decision: "PENDING_APPROVAL", sendStatus: "SKIPPED", status: "REJECTED" });
    await fixture({ channel: "MESSENGER", incoming: Date.parse(period.to) - start });
    await fixture({ incoming: -1 });
    await fixture({ pageId: otherPage, decision: "READY_TO_SEND", sendStatus: "SENT", attempt: 1000 });

    assert.deepEqual((await captureReplyEffectiveness(db, page, {
      from: "2026-11-01T00:00:00+07:00", to: "2026-11-02T00:00:00+07:00", channel: "MESSENGER",
    })).period, period);
    await assert.rejects(captureReplyEffectiveness(db, page, { from: "2026-02-30T00:00Z", to: period.to }), error => error.status === 400);

    const cookies = {};
    for (const role of ["EDITOR", "REVIEWER"]) {
      const token = randomUUID();
      const user = await db.user.create({ data: { email: `${token}@test.invalid`, name: "Report QA", role,
        passwordHash: await hashPassword("unused-test-password") } });
      userIds.push(user.id);
      await db.session.create({ data: { tokenHash: tokenHash(token), userId: user.id, expiresAt: new Date(Date.now() + 60000) } });
      cookies[role] = `comm_session=${token}`;
    }
    backend = app.listen(0, "127.0.0.1");
    await once(backend, "listening");
    const backendUrl = `http://127.0.0.1:${backend.address().port}`;
    const reportPath = "/api/reply-effectiveness-reports";
    const callback = "/api/workflow-internal/reply-effectiveness-reports/callback";
    async function request(path, { method = "GET", body, cookie, token } = {}) {
      const response = await fetch(backendUrl + path, { method, headers: {
        "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...(token ? { "x-comm-token": token } : {}),
      }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }
    n8n = createServer((req, res) => {
      const handle = (async () => {
        try {
          assert.equal(req.url, "/webhook/reply-effectiveness-report");
          assert.equal(req.headers["x-comm-token"], secret);
          let data = "";
          for await (const chunk of req) data += chunk;
          assert.doesNotMatch(data, /private-(inbound|reply)-content/);
          const body = JSON.parse(data);
          receivedPayloads.push(body);
          const computed = runGeneratedNodes(body);
          const send = () => request(callback, { method: "POST", body: computed, token: secret });
          if (corruptResult) {
            computed.result.overall.received += 1;
            const result = await send();
            assert.equal(result.status, 400);
            res.writeHead(result.status).end();
            return;
          }
          const results = await Promise.all([send(), send()]);
          callbackStatuses.push(...results.map(result => result.body.ignored));
          assert.ok(results.every(result => result.status === 200));
          res.writeHead(200).end();
        } catch (error) {
          callbackFailure = error;
          res.writeHead(500).end();
        }
      })();
      handlers.push(handle);
    }).listen(0, "127.0.0.1");
    await once(n8n, "listening");
    process.env.N8N_BASE_URL = `http://127.0.0.1:${n8n.address().port}`;

    assert.equal((await request(reportPath)).status, 401);
    assert.equal((await request(reportPath, { method: "POST", body: period, cookie: cookies.REVIEWER })).status, 403);
    assert.equal((await request(callback, { method: "POST", body: {} })).status, 401);
    const created = await request(reportPath, { method: "POST", body: period, cookie: cookies.EDITOR });
    assert.equal(created.status, 201);
    const { id } = created.body.data;
    reportIds.push(id);
    async function waitFor(status) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const response = await request(`${reportPath}/${id}`, { cookie: cookies.REVIEWER });
        if (response.body.data?.status === status) return response.body.data;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw callbackFailure ?? new Error(`Report did not reach ${status}`);
    }
    await waitFor("FAILED");
    assert.equal((await request(`/api/artifacts/${id}/retry`, { method: "POST", cookie: cookies.EDITOR })).status, 409);
    corruptResult = false;
    const retry = await request(`${reportPath}/${id}/retry`, { method: "POST", cookie: cookies.EDITOR });
    assert.equal(retry.status, 200);
    const report = await waitFor("COMPLETED");
    await Promise.all(handlers);
    assert.equal(callbackFailure, undefined);
    assert.deepEqual(callbackStatuses.sort(), [false, true]);
    assert.deepEqual(receivedPayloads[1].context, receivedPayloads[0].context);
    const { result } = report;
    assert.equal(result.overall.received, 8);
    assert.equal(result.overall.counts.SENT_AUTO, 2);
    assert.equal(result.overall.counts.SENT_REVIEWED, 1);
    assert.equal(result.overall.counts.FAILED, 1);
    assert.equal(result.overall.counts.UNCERTAIN, 1);
    assert.equal(result.overall.counts.TRANSFERRED, 1);
    assert.equal(result.overall.counts.PENDING_REVIEW, 1);
    assert.equal(result.overall.counts.REJECTED, 1);
    assert.deepEqual(result.overall.deliveryRate, { numerator: 3, denominator: 8, percent: 37.5 });
    assert.deepEqual(result.overall.responseTime, { sampleCount: 2, totalMilliseconds: 7000, averageSeconds: 3.5 });
    assert.deepEqual(result.channels.map(({ channel, received }) => [channel, received]), [["COMMENT", 5], ["MESSENGER", 3]]);
    assert.equal((await request(reportPath, { cookie: cookies.REVIEWER })).body.data.some(row => row.id === id), true);
    assert.equal((await request("/api/artifacts", { cookie: cookies.REVIEWER })).body.data.some(row => row.id === id), false);
    process.env.FACEBOOK_PAGE_ID = otherPage;
    assert.equal((await request(`${reportPath}/${id}`, { cookie: cookies.REVIEWER })).status, 404);
    assert.equal((await request(reportPath, { cookie: cookies.REVIEWER })).body.data.some(row => row.id === id), false);
  } finally {
    if (n8n) await new Promise(resolve => n8n.close(resolve));
    if (backend) await new Promise(resolve => backend.close(resolve));
    await db.auditLog.deleteMany({ where: { entityId: { in: reportIds } } });
    await db.workflowJob.deleteMany({ where: { entityId: { in: reportIds }, kind: replyEffectivenessKind } });
    await db.workflowArtifact.deleteMany({ where: { id: { in: reportIds } } });
    await db.replyDecision.deleteMany({ where: { adviceKey: { in: fixtureIds } } });
    await db.adviceInbound.deleteMany({ where: { id: { in: fixtureIds } } });
    await db.session.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.$disconnect();
  }
});
