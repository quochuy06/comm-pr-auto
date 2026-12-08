import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { publishDueSchedule, reconcileFacebookPost } from "../src/services/facebookPublishing.js";
import { publicationHash } from "../src/services/expansion.js";
import { createPrContent, approvePrContent } from "../src/services/pr.js";

test("PR delivery connects confirmed publication, permission, one send, and reconciliation", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async t => {
  const pageId = `8${String(BigInt(`0x${randomUUID().replaceAll("-", "")}`)).slice(0, 12)}`;
  const vars = {
    FACEBOOK_PAGE_ID: pageId, FACEBOOK_GRAPH_API_VERSION: "v26.0", FACEBOOK_PAGE_ACCESS_TOKEN: "synthetic-page-token",
    N8N_CALLBACK_SECRET: randomUUID(),
  };
  const previousEnv = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const postIds = [], scheduleIds = [], userIds = [], contentIds = [];
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const api = `http://127.0.0.1:${server.address().port}/api`;
  const nativeFetch = globalThis.fetch;
  let sends = 0, mode = "success", remote = [], sequence = 100;
  const sentPosts = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    if (input.startsWith(api + "/")) return nativeFetch(input, options);
    const url = new URL(input);
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(url.searchParams.has("access_token"), false);
    if (url.pathname === "/v26.0/me") return Response.json({ id: pageId });
    const match = url.pathname.match(new RegExp(`^/v26.0/(${pageId}_\\d+)/comments$`));
    assert.ok(match, url.pathname);
    if (options.method === "GET") return Response.json({ data: remote });
    assert.equal(options.body.get("message"), "Comment PR đã duyệt.");
    sends++;
    sentPosts.push(match[1]);
    if (mode === "timeout") throw new Error("simulated timeout after POST");
    return Response.json({ id: `300_${sends}` });
  });
  const internalPath = "/workflow-internal/pr-delivery";
  const internal = { "x-comm-token": vars.N8N_CALLBACK_SECRET };
  const call = (path, { method = "GET", body, auth = {} } = {}) => fetch(api + path, {
    method, headers: { "content-type": "application/json", ...auth }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  async function account(role) {
    const token = randomUUID();
    const user = await db.user.create({ data: {
      name: "PR QA", email: `${token}@qa.invalid`, role, passwordHash: "fixture",
      sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 180000) } },
    } });
    userIds.push(user.id);
    return { cookie: `comm_session=${token}` };
  }
  const data = async response => {
    const output = await response.json();
    assert.ok(response.ok, JSON.stringify(output));
    return output.data;
  };
  async function draft(text = "Comment PR đã duyệt.", owner = pageId) {
    const content = await createPrContent(db, { text, pageId: owner });
    contentIds.push(content.id);
    await approvePrContent(db, content.id, { expectedVersion: content.version, reviewedBy: "reviewer" });
    return { contentId: content.id, expectedVersion: content.version };
  }
  async function approvedPost() {
    const p = await db.post.create({ data: {
      topic: "PR delivery fixture", headline: "Bài đã duyệt", content: "Nội dung",
      approvedBy: "reviewer", bannerUrl: "/media/fabc.jpg", status: "APPROVED",
    } });
    postIds.push(p.id);
    return p;
  }
  async function schedule(auth, pr, target = "FACEBOOK", expected = 200) {
    const p = await approvedPost();
    const result = await call(`/posts/${p.id}/schedule`, {
      auth, method: "POST", body: { pr, target, confirmFacebook: true, scheduledAt: new Date(Date.now() - 1000).toISOString() },
    });
    assert.equal(result.status, expected, JSON.stringify(await result.clone().json()));
    if (!result.ok) return null;
    const row = await data(result);
    scheduleIds.push(row.id);
    return row;
  }
  function publish(row, ambiguous = false) {
    return publishDueSchedule(db, row.id, row.updatedAt, { clientFactory: () => ({
      prepare: async () => ({}),
      publish: async () => {
        if (ambiguous) throw new Error("uncertain publication");
        return { externalPostId: `${pageId}_${++sequence}` };
      },
    }) });
  }
  const queued = scheduleId => db.prOutbox.findFirst({ where: { scheduleId } });
  const candidates = async () => (await (await call(internalPath + "/candidates", { auth: internal })).json()).candidates;
  const deliver = async id => {
    const response = await call(internalPath + "/send", { auth: internal, method: "POST", body: { id } });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result.status;
  };
  const confirm = (id, auth, expectedVersion = 1, confirmFacebook = true) => call(`/pr/outbox/${id}/confirm`, {
    auth, method: "POST", body: { expectedVersion, confirmFacebook },
  });
  const reconcile = (id, auth, externalId) => call(`/pr/outbox/${id}/reconcile`, { auth, method: "POST", body: { externalId } });
  try {
    const [admin, editor, reviewer] = await Promise.all(["ADMIN", "EDITOR", "REVIEWER"].map(account));
    const configure = async selected => {
      const previous = await data(await call("/pr/config", { auth: admin }));
      return data(await call("/pr/config", { auth: admin, method: "PUT", body: { mode: selected, version: previous.version } }));
    };
    const selection = await draft();
    const wrongPage = await draft(undefined, "42");
    const disabled = await data(await call("/pr/config", { auth: admin }));
    assert.equal(disabled.mode, "OFF");
    await schedule(editor, selection, "FACEBOOK", 409);
    await configure("AUTO");
    await schedule(editor, wrongPage, "FACEBOOK", 409);
    await schedule(editor, selection, "SIMULATOR", 400);
    const legacyPost = await approvedPost();
    const simulator = await db.postSchedule.create({ data: {
      postId: legacyPost.id, target: "SIMULATOR", scheduledAt: new Date(), contentHash: publicationHash(legacyPost),
    } });
    assert.equal((await publish({ ...simulator, updatedAt: simulator.updatedAt.toISOString() })).status, "PUBLISHED");
    assert.equal(await queued(simulator.id), null);
    const noPr = await schedule(editor);
    await publish(noPr);
    assert.equal(await queued(noPr.id), null);
    assert.equal((await call(internalPath + "/candidates")).status, 401);
    assert.equal((await call(internalPath + "/send", { method: "POST", body: { id: randomUUID() } })).status, 401);

    const auto = await schedule(editor, selection);
    assert.equal(await queued(auto.id), null);
    assert.equal((await publish(auto, true)).status, "UNCERTAIN");
    assert.equal(await queued(auto.id), null);
    const verifiedId = `${pageId}_${++sequence}`;
    assert.equal((await reconcileFacebookPost(db, auto.id, verifiedId, "QA admin", {
      verifyPost: async () => ({ externalPostId: verifiedId }),
    })).status, "PUBLISHED");
    const first = await queued(auto.id);
    assert.equal(first.status, "PENDING");
    assert.deepEqual(await candidates(), [{ id: first.id }]);
    assert.deepEqual((await Promise.all([deliver(first.id), deliver(first.id)])).sort(), ["IGNORED", "SENT"]);
    assert.deepEqual(sentPosts, [verifiedId]);
    assert.equal(await db.prOutbox.count({ where: { scheduleId: auto.id } }), 1);

    await configure("SEMI_AUTO");
    const semi = await schedule(editor, selection);
    const publication = await publish(semi);
    const second = await queued(semi.id);
    assert.equal(second.status, "WAITING_APPROVAL");
    assert.deepEqual(await candidates(), []);
    assert.equal(await deliver(second.id), "IGNORED");
    assert.equal((await confirm(second.id, editor)).status, 403);
    assert.equal((await confirm(second.id, reviewer, 1, false)).status, 400);
    assert.equal((await confirm(second.id, reviewer, 2)).status, 409);
    const confirmations = await Promise.all([confirm(second.id, reviewer), confirm(second.id, reviewer)]);
    assert.deepEqual(confirmations.map(r => r.status).sort(), [200, 409]);
    mode = "timeout";
    assert.equal(await deliver(second.id), "UNCERTAIN");
    assert.equal(await deliver(second.id), "IGNORED");
    assert.equal(sends, 2);
    assert.equal(sentPosts[1], publication.externalPostId);
    assert.deepEqual(await candidates(), []);
    const externalId = "500_600";
    const found = { id: externalId, created_time: new Date().toISOString(), message: "Comment PR đã duyệt." };
    remote = [{ ...found, from: { id: "423" } }];
    assert.equal((await reconcile(second.id, admin, externalId)).status, 409);
    remote = [{ ...found, from: { id: pageId } }];
    assert.equal((await reconcile(second.id, admin, externalId)).status, 200);
    assert.equal((await queued(semi.id)).externalId, externalId);
    assert.equal(sends, 2);

    await configure("AUTO");
    const crash = await schedule(editor, selection);
    await publish(crash);
    const crashRow = await queued(crash.id);
    await db.prOutbox.update({ where: { id: crashRow.id }, data: { status: "SENDING", attemptedAt: new Date(Date.now() - 360000) } });
    assert.deepEqual(await candidates(), []);
    assert.equal((await queued(crash.id)).status, "UNCERTAIN");

    const switched = await schedule(editor, selection);
    await publish(switched);
    await configure("OFF");
    assert.equal((await queued(switched.id)).status, "CANCELLED");
    assert.equal(await deliver((await queued(switched.id)).id), "IGNORED");

    await configure("SEMI_AUTO");
    const edited = await schedule(editor, selection);
    const notYetPublished = await schedule(editor, selection);
    await publish(edited);
    await data(await call(`/pr/content/${selection.contentId}`, {
      auth: editor, method: "PATCH", body: { text: "Phiên bản mới", expectedVersion: 1 },
    }));
    assert.equal((await queued(edited.id)).status, "FAILED");
    await publish(notYetPublished);
    assert.equal(await queued(notYetPublished.id), null);
    assert.equal(sends, 2);
  } finally {
    await new Promise(resolve => server.close(resolve));
    const rows = await db.prOutbox.findMany({ where: { pageId } });
    await db.auditLog.deleteMany({ where: { entityId: { in: [...postIds, ...scheduleIds, ...contentIds, ...rows.map(r => r.id)] } } });
    await db.prOutbox.deleteMany({ where: { pageId } });
    await db.prConfig.deleteMany({ where: { pageId } });
    await db.prContent.deleteMany({ where: { id: { in: contentIds } } });
    await db.post.deleteMany({ where: { id: { in: postIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
