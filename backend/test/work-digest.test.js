import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { workDigestKind } from "../src/services/workDigest.js";

const workflow = JSON.parse(readFileSync(new URL("../../n8n/workflows/bao-07-work-digest.json", import.meta.url), "utf8"));
const prioritize = workflow.nodes.find(node => node.type === "n8n-nodes-base.code");
const runCode = data => new Function("$input", prioritize.parameters.jsCode)({ first: () => ({ json: { data } }) })[0].json;

test("BAO-WF07 prioritizes pending work and verifies digest snapshot shape", () => {
  const capturedAt = "2026-12-01T01:15:00.000Z";
  const day = "2026-12-01";
  const input = { id: "artifact", captureId: "capture", snapshot: { day, capturedAt, counts: {
    POST_PENDING: 2, CRISIS_OPEN: 2, KNOWLEDGE_PENDING: 0, REPLY_OVERDUE: 1, REPLY_PENDING: 3, CRISIS_REVIEW: 1,
  } } };
  assert.deepEqual(runCode(input), { id: input.id, captureId: input.captureId, result: { day, capturedAt, groups: [
    { key: "CRISIS_REVIEW", priority: "URGENT", count: 1 },
    { key: "CRISIS_OPEN", priority: "URGENT", count: 2 },
    { key: "REPLY_OVERDUE", priority: "HIGH", count: 1 },
    { key: "REPLY_PENDING", priority: "NORMAL", count: 3 },
    { key: "POST_PENDING", priority: "NORMAL", count: 2 },
  ] } });
  const counts = { ...input.snapshot.counts, CRISIS_REVIEW: -1 };
  assert.throws(() => runCode({ ...input, snapshot: { ...input.snapshot, counts } }), /không hợp lệ/);
});

test("BAO-WF07 persists one dashboard digest per Page and day with verified, replay-safe callbacks", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  const pageId = "9979760701";
  const otherPageId = "9979760702";
  const secret = randomUUID();
  const fixture = randomUUID();
  const sessionToken = randomUUID();
  const env = {
    FACEBOOK_PAGE_ID: pageId, FACEBOOK_PAGE_ACCESS_TOKEN: "synthetic-test-token",
    FACEBOOK_GRAPH_API_VERSION: "v25.0", N8N_CALLBACK_SECRET: secret,
  };
  const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let server;
  let userId;
  const posts = [];
  const inboundIds = [];
  const docs = [];
  try {
    const user = await db.user.create({ data: {
      email: `${fixture}@test.invalid`, name: "Digest QA", role: "REVIEWER", passwordHash: "unused",
    } });
    userId = user.id;
    await db.session.create({ data: {
      tokenHash: tokenHash(sessionToken), userId, expiresAt: new Date(Date.now() + 60000),
    } });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const digest = "/dashboard/work-digest";
    const internal = "/workflow-internal/work-digest";
    async function request(path, { method = "GET", body, token, session = false } = {}) {
      const response = await fetch(base + path, { method, headers: {
        "content-type": "application/json",
        ...(token ? { "x-comm-token": token } : {}),
        ...(session ? { cookie: `comm_session=${sessionToken}` } : {}),
      }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, data: await response.json().then(json => json.data) };
    }
    const capture = async () => {
      const result = await request(internal + "/capture", { method: "POST", token: secret });
      assert.equal(result.status, 200);
      return result.data;
    };
    const callback = body => request(internal + "/callback", { method: "POST", token: secret, body });
    assert.equal((await request(digest)).status, 401);
    assert.equal((await request(internal + "/capture", { method: "POST", session: true })).status, 401);
    assert.equal((await request(internal + "/callback", { method: "POST" })).status, 401);
    assert.equal((await request(digest, { session: true })).data, null);

    const first = await capture();
    assert.equal((await callback(runCode(first))).data.saved, true);
    const post = await db.post.create({ data: { topic: fixture, status: "PENDING_APPROVAL" } });
    posts.push(post.id);
    for (const status of ["OPEN", "PENDING_APPROVAL", "RESOLVED"]) {
      await db.alert.create({ data: { postId: post.id, evidence: ["private-evidence"], trigger: "private-trigger", status } });
    }
    for (const [page, overdue, status] of [
      [pageId, true, "PENDING"], [pageId, false, "PENDING"], [pageId, true, "APPROVED"], [otherPageId, true, "PENDING"],
    ]) {
      const inbound = await db.adviceInbound.create({ data: {
        remoteId: randomUUID(), pageId: page, channel: "COMMENT", mode: "SEMI_AUTO",
        configVersion: 1, incomingAt: new Date(), text: "private-inbound",
      } });
      inboundIds.push(inbound.id);
      await db.replyDecision.create({ data: {
        pageId: page, adviceKey: inbound.id, channel: "COMMENT", mode: "SEMI_AUTO", decision: "NEEDS_HUMAN",
        inboundText: "private-inbound", status, escalatedAt: overdue ? new Date() : null,
      } });
    }
    for (const [page, archivedAt] of [[pageId, null], [pageId, new Date()], [otherPageId, null]]) {
      const document = await db.knowledgeDocument.create({ data: {
        pageId: page, title: fixture, archivedAt, versions: { create: {
          body: {}, status: "PENDING_APPROVAL", version: 1, createdBy: fixture,
        } },
      } });
      docs.push(document.id);
    }

    const [second, third] = await Promise.all([capture(), capture()]);
    assert.equal(second.id, first.id);
    assert.equal(third.id, first.id);
    const stored = await db.workflowArtifact.findUniqueOrThrow({ where: { id: first.id } });
    const latest = [second, third].find(item => item.captureId === stored.input.captureId);
    assert.ok(latest);
    assert.doesNotMatch(JSON.stringify(latest), /private-/);
    assert.deepEqual(latest.snapshot.counts, {
      CRISIS_REVIEW: first.snapshot.counts.CRISIS_REVIEW + 1,
      CRISIS_OPEN: first.snapshot.counts.CRISIS_OPEN + 1,
      REPLY_OVERDUE: 1, REPLY_PENDING: 1,
      POST_PENDING: first.snapshot.counts.POST_PENDING + 1, KNOWLEDGE_PENDING: 1,
    });
    assert.equal((await callback(runCode(first))).data.saved, false);
    assert.deepEqual((await request(digest, { session: true })).data, runCode(first).result);
    const expected = runCode(latest);
    assert.equal((await callback({ ...expected, result: { ...expected.result, groups: [] } })).status, 400);
    const callbacks = await Promise.all([callback(expected), callback(expected)]);
    assert.deepEqual(callbacks.map(result => result.data.saved).sort(), [false, true]);
    assert.deepEqual((await request(digest, { session: true })).data, expected.result);
    assert.equal((await request(digest + `?pageId=${otherPageId}`, { session: true })).status, 404);
    assert.ok(!(await request("/artifacts", { session: true })).data.some(artifact => artifact.id === first.id));
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await db.workflowArtifact.deleteMany({ where: { kind: workDigestKind, input: { path: ["pageId"], equals: pageId } } });
    await db.knowledgeDocument.deleteMany({ where: { id: { in: docs } } });
    await db.replyDecision.deleteMany({ where: { adviceKey: { in: inboundIds } } });
    await db.adviceInbound.deleteMany({ where: { id: { in: inboundIds } } });
    await db.post.deleteMany({ where: { id: { in: posts } } });
    if (userId) {
      await db.session.deleteMany({ where: { userId } });
      await db.user.delete({ where: { id: userId } });
    }
    await db.$disconnect();
  }
});
