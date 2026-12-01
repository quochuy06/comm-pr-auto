import { readFileSync } from "node:fs";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/app.js";
import prisma from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { createFacebookClient } from "../src/services/facebook.js";
import { pageConnectionHealthKind, probePageConnection } from "../src/services/pageConnectionHealth.js";

const config = { pageId: "654321", token: "synthetic-page-token", userToken: "synthetic-user-token", version: "v26.0" };
const blueprint = JSON.parse(readFileSync(new URL("../../n8n/workflows/huy-05-page-health.json", import.meta.url)));
const classify = blueprint.nodes.find(node => node.type === "n8n-nodes-base.code").parameters.jsCode;
const executeCode = (json) => JSON.parse(JSON.stringify(vm.runInNewContext(`(function(){${classify}})()`, {
  $input: { first: () => ({ json }) },
}).json));

test("Page health classifies Graph errors and checks only safe read capabilities", async () => {
  const calls = [];
  const sentinel = "private-Graph-body";
  const probe = async (reply, overrides = {}) => {
    calls.length = 0;
    const clientFactory = (settings) => createFacebookClient(settings, async (raw, options) => {
      const url = new URL(raw);
      assert.equal(url.hostname, "graph.facebook.com");
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(url.searchParams.has("access_token"), false);
      calls.push(url.pathname.split("/").at(-1));
      const auth = url.pathname.endsWith("/permissions") ? config.userToken : config.token;
      assert.equal(options.headers.Authorization, `Bearer ${auth}`);
      return reply(url.pathname);
    });
    const output = executeCode(await probePageConnection({ clientFactory, config: { ...config, ...overrides } }));
    for (const privateValue of [sentinel, config.token, config.userToken]) assert.ok(!JSON.stringify(output).includes(privateValue));
    return output;
  };
  const identity = () => Response.json({ id: config.pageId, name: sentinel });
  const ok = await probe(path => {
    if (path.endsWith("/me")) return identity();
    return Response.json({ data: path.endsWith("/permissions") ? [{ permission: "pages_messaging", status: "granted" }] : [{ id: sentinel }] });
  });
  assert.equal(ok.status, "OK");
  assert.deepEqual(ok.checks, { identity: "OK", readPosts: "OK", messengerGrant: "OK" });
  assert.deepEqual(calls.sort(), ["me", "permissions", "published_posts"]);
  const expired = await probe(() => Response.json({ error: { code: 190, message: sentinel } }, { status: 400 }));
  assert.equal(expired.status, "AUTH_REQUIRED");
  assert.deepEqual(calls, ["me"]);
  const wrong = await probe(() => Response.json({ id: "123" }));
  assert.equal(wrong.status, "WRONG_PAGE");
  const permission = await probe(path => path.endsWith("/me") ? identity() : Response.json({ data: [] }));
  assert.equal(permission.status, "PERMISSION_REQUIRED");
  assert.equal(permission.checks.readPosts, "OK");
  assert.equal(permission.checks.messengerGrant, "PERMISSION_REQUIRED");
  const readPermission = await probe(path => path.endsWith("/me") ? identity() :
    Response.json({ error: { code: 283, message: sentinel } }, { status: 400 }), { userToken: "" });
  assert.equal(readPermission.checks.readPosts, "PERMISSION_REQUIRED");
  assert.equal(readPermission.checks.messengerGrant, "NOT_CHECKED");
  assert.equal((await probe(() => { throw new Error(sentinel); })).status, "UNAVAILABLE");
  assert.equal((await probe(() => new Response(sentinel, { status: 503 }))).status, "UNAVAILABLE");
  assert.equal((await probe(() => new Response(sentinel, { status: 401 }))).status, "AUTH_REQUIRED");
  assert.equal(executeCode(await probePageConnection({ config: null })).status, "NOT_CONFIGURED");
});

test("Page health webhook stores latest status, rejects stale scope, and deduplicates concurrent alerts", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async (t) => {
  const pageId = `7${String(BigInt(`0x${randomUUID().replaceAll("-", "")}`)).slice(0, 12)}`;
  const key = `${pageConnectionHealthKind}:${pageId}`;
  const env = {
    FACEBOOK_PAGE_ID: pageId, FACEBOOK_GRAPH_API_VERSION: config.version, FACEBOOK_PAGE_ACCESS_TOKEN: config.token,
    FACEBOOK_USER_ACCESS_TOKEN: "", N8N_CALLBACK_SECRET: randomUUID(),
  };
  const previousEnv = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const user = await prisma.user.create({ data: {
    email: `${randomUUID()}@test.invalid`, name: "Page Health QA", role: "REVIEWER", passwordHash: "fixture",
  } });
  const sessionToken = randomUUID();
  await prisma.session.create({ data: {
    userId: user.id, tokenHash: tokenHash(sessionToken), expiresAt: new Date(Date.now() + 60000),
  } });
  const originalFetch = globalThis.fetch;
  let expired = true;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    if (input.startsWith(base + "/")) return originalFetch(input, options);
    const url = new URL(input);
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(options.method, "GET");
    if (url.pathname.endsWith("/me")) return expired
      ? Response.json({ error: { code: 190 } }, { status: 400 })
      : Response.json({ id: pageId });
    assert.equal(url.pathname, `/${config.version}/${pageId}/published_posts`);
    return Response.json({ data: [] });
  });
  const internal = { "x-comm-token": env.N8N_CALLBACK_SECRET };
  const session = { cookie: `comm_session=${sessionToken}` };
  const statusPath = base + "/facebook/connection/status";
  const probePath = base + "/workflow-internal/page-health/probe";
  const save = (snapshot) => fetch(base + "/workflow-internal/page-health/result", {
    method: "POST", headers: { ...internal, "content-type": "application/json" }, body: JSON.stringify(snapshot),
  });
  const logCount = (action) => prisma.auditLog.count({ where: { entityId: key, action } });
  try {
    assert.equal((await fetch(probePath)).status, 401);
    assert.equal((await fetch(statusPath)).status, 401);
    assert.equal((await (await fetch(statusPath, { headers: session })).json()).data, null);
    const snapshot = executeCode(await (await fetch(probePath, { headers: internal })).json());
    assert.equal(snapshot.status, "AUTH_REQUIRED");
    assert.equal((await save({ ...snapshot, pageId: "100" })).status, 409);
    assert.equal((await save({ ...snapshot, status: "OK" })).status, 400);
    const duplicate = await Promise.all([save(snapshot), save(snapshot)]);
    assert.deepEqual((await Promise.all(duplicate.map(r => r.json()))).map(r => r.applied).sort(), [false, true]);
    assert.equal(await logCount("PAGE_CONNECTION_ALERT"), 1);
    const earlier = { ...snapshot, checkedAt: new Date(Date.parse(snapshot.checkedAt) - 100).toISOString() };
    assert.equal((await (await save(earlier)).json()).applied, false);
    const repeated = executeCode(await (await fetch(probePath, { headers: internal })).json());
    assert.equal((await (await save(repeated)).json()).applied, true);
    assert.equal(await logCount("PAGE_CONNECTION_ALERT"), 1);
    expired = false;
    const recovered = executeCode(await (await fetch(probePath, { headers: internal })).json());
    assert.equal((await (await save(recovered)).json()).applied, true);
    const result = (await (await fetch(statusPath, { headers: session })).json()).data;
    assert.equal(result.status, "OK");
    assert.equal(result.pageId, pageId);
    assert.equal(await logCount("PAGE_CONNECTION_RECOVERED"), 1);
    assert.ok(!(await (await fetch(base + "/artifacts", { headers: session })).json()).data.some(row => row.dedupeKey === key));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await prisma.auditLog.deleteMany({ where: { entityId: key } });
    await prisma.workflowArtifact.deleteMany({ where: { dedupeKey: key } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
