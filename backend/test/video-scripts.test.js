import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import vm from "node:vm";
import { app } from "../src/app.js";
import { tokenHash } from "../src/lib/security.js";
import db from "../src/prisma.js";
import { knowledgeScope } from "../src/services/knowledge.js";
import { createVideoJob, submitQueuedVideo } from "../src/services/videoJobs.js";

const workflow = JSON.parse(readFileSync(new URL("../../n8n/workflows/hoang-06-video-script.json", import.meta.url)));
const contextStep = "05 Validate approved sources";
const draftStep = "09 Validate scenes and citations";
const reviewStep = "13 Verify factual review";
const gemini = (body) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] });
const draft = (sourceIds) => ({
  title: "Một ly cà phê", prompt: "Máy quay chuyển động tới ly cà phê.",
  scenes: [{ seconds: 8, visual: "Ly cà phê ở quầy", narration: "Cà phê được phục vụ tại quầy.", sourceIds }],
});
const review = { grounded: true, reason: "Khớp nguồn đã duyệt." };

function runNode(name, json, refs = {}) {
  const node = workflow.nodes.find((item) => item.name === name);
  assert.ok(node, name);
  return vm.runInNewContext(`(function(){${node.parameters.jsCode}\n})()`, {
    $json: json, $: (ref) => ({ first: () => ({ json: refs[ref] }) }),
  }).json;
}

test("HOANG-WF06 n8n checks scene length, citations, reviewer errors and contradictory facts", () => {
  const env = { entityId: "article", pageId: "900", context: { duration: 8, aspectRatio: "9:16" } };
  const data = { article: { id: "article" }, duration: 8, aspectRatio: "9:16",
    sources: [{ id: "knowledge", version: 1 }] };
  const refs = { [contextStep]: { data, env } };
  const good = draft(["article", "knowledge"]);
  const generated = runNode(draftStep, gemini(good), refs);
  assert.deepEqual(structuredClone(generated.draft), good);
  for (const bad of [
    draft(["unapproved"]), draft(["article", "article"]), draft([]),
    { ...good, scenes: [{ ...good.scenes[0], seconds: 7 }] },
  ]) assert.equal(runNode(draftStep, gemini(bad), refs).fail.code, "VIDEO_SCRIPT_DRAFT_FAILED");
  const reviewRefs = { [draftStep]: generated };
  assert.equal(runNode(reviewStep, { error: { status: 503 } }, reviewRefs).fail.code, "VIDEO_SCRIPT_REVIEW_FAILED");
  assert.equal(runNode(reviewStep, gemini({ ...review, grounded: false }), reviewRefs).fail.code, "VIDEO_SCRIPT_UNGROUNDED");
  const completed = runNode(reviewStep, gemini(review), reviewRefs);
  assert.equal(completed.status, "SUCCEEDED");
  assert.deepEqual(JSON.parse(JSON.stringify(completed.sources)), [{ id: "knowledge", version: 1, pageId: "900" }]);
});

const skip = process.env.RUN_DB_TESTS !== "true";
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("HOANG-WF06 HTTP contract saves one editable draft, fences stale inputs and requires manual acceptance", { skip }, async (t) => {
  const postfix = randomUUID();
  const secret = `video-script-test-${postfix}`;
  const old = { N8N_BASE_URL: process.env.N8N_BASE_URL, N8N_CALLBACK_SECRET: process.env.N8N_CALLBACK_SECRET };
  const tokens = { ADMIN: randomUUID(), REVIEWER: randomUUID() };
  const emails = { ADMIN: `video-admin-${postfix}@example.test`, REVIEWER: `video-reviewer-${postfix}@example.test` };
  const posts = [];
  const docs = [];
  const jobs = [];
  const dispatches = [];
  const fakeN8n = createServer(async (req, res) => {
    for await (const chunk of req) dispatches.push({ path: req.url, secret: req.headers["x-comm-token"], envelopePart: chunk });
    res.writeHead(200).end();
  });
  const server = createServer(app);
  t.after(async () => {
    fakeN8n.close();
    server.close();
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.workflowJob.deleteMany({ where: { id: { in: jobs } } });
    await db.auditLog.deleteMany({ where: { actor: { in: Object.values(emails) } } });
    await db.post.deleteMany({ where: { id: { in: posts } } });
    await db.knowledgeDocument.deleteMany({ where: { id: { in: docs } } });
    await db.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
  });

  process.env.N8N_BASE_URL = await listen(fakeN8n);
  process.env.N8N_CALLBACK_SECRET = secret;
  const endpoint = await listen(server);
  for (const [role, email] of Object.entries(emails)) {
    const user = await db.user.create({ data: { name: "Video QA", email, passwordHash: "test", role } });
    await db.session.create({ data: { userId: user.id, tokenHash: tokenHash(tokens[role]), expiresAt: new Date(Date.now() + 60000) } });
  }
  async function call(path, body, { method = body ? "POST" : "GET", role = "ADMIN", internal } = {}) {
    const response = await fetch(endpoint + path, { method, headers: {
      "content-type": "application/json",
      ...(role ? { cookie: `comm_session=${tokens[role]}` } : {}),
      ...(internal ? { "x-comm-token": secret } : {}),
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json = await response.json();
    return { status: response.status, data: json.data, message: json.message };
  }

  async function makeSource(pageId) {
    const doc = await db.knowledgeDocument.create({ data: { pageId, title: "Giờ phục vụ" } });
    docs.push(doc.id);
    const source = await db.knowledgeVersion.create({ data: {
      documentId: doc.id, version: 1, status: "APPROVED", body: {}, createdBy: "qa",
      chunks: { create: { ordinal: 0, text: "Cà phê được phục vụ tại quầy.", locator: "FAQ" } },
    } });
    await db.knowledgeDocument.update({ where: { id: doc.id }, data: { activeVersionId: source.id } });
    return source;
  }
  async function makePost(status, sources = []) {
    const post = await db.post.create({ data: {
      topic: "Cà phê", content: "Cà phê được phục vụ tại quầy.", approvedBy: emails.ADMIN, status,
      contentReview: { groundedSources: sources.map(({ id, version }) => ({ id, version })) },
    } });
    posts.push(post.id);
    return post;
  }
  const pageId = knowledgeScope();
  const goodSource = await makeSource(pageId);
  const otherSource = await makeSource("other-page");
  const approved = await makePost("APPROVED", [goodSource]);
  const unapproved = await makePost("DRAFT");
  const wrongPage = await makePost("APPROVED", [otherSource]);
  const postBody = (post) => ({ postId: post.id, duration: 8, aspectRatio: "9:16" });
  const path = "/api/video/scripts";

  const postChoose = await call(`${path}/posts`);
  assert.ok(postChoose.data.some(({ id }) => id === approved.id));
  assert.ok(!postChoose.data.some(({ id }) => id === unapproved.id));
  assert.equal((await call(path, postBody(unapproved))).status, 409);
  assert.equal((await call(path, postBody(wrongPage))).status, 409);
  assert.equal((await call(path, postBody(approved), { role: "REVIEWER" })).status, 403);

  async function start(post) {
    dispatches.length = 0;
    const res = await call(path, postBody(post));
    assert.equal(res.status, 201, res.message);
    jobs.push(res.data.jobId);
    assert.equal(res.data.status, "RUNNING");
    assert.ok(dispatches.every(({ path, secret: token }) => path === "/webhook/draft-video-script" && token === secret));
    const env = JSON.parse(Buffer.concat(dispatches.map(({ envelopePart }) => envelopePart)));
    assert.equal(env.jobId, res.data.jobId);
    assert.equal(env.entityId, post.id);
    return env;
  }

  const env = await start(approved);
  const internalContext = "/api/workflow-internal/video-script/context";
  const identifiers = { jobId: env.jobId, attemptId: env.attemptId };
  assert.equal((await call(internalContext, identifiers, { role: null })).status, 401);
  const loaded = await call(internalContext, identifiers, { role: null, internal: true });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.data.article.id, approved.id);
  assert.deepEqual(loaded.data.sources[0].excerpts, ["Cà phê được phục vụ tại quầy."]);
  assert.equal(loaded.data.sources[0].id, goodSource.id);

  function callback(envelope, { post = approved, source = goodSource, status = "SUCCEEDED" } = {}) {
    const payload = { ...envelope, status, result: { draft: draft([post.id, source.id]), review },
      sources: [{ id: source.id, version: source.version, pageId }],
      ...(status === "PARTIAL" ? { error: { code: "AI_PARTIAL", message: "Một phần" } } : {}) };
    return call("/api/webhooks/contract-v1", payload, { role: null, internal: true });
  }
  assert.equal((await callback(env, { status: "PARTIAL" })).status, 400);
  const receipt = await callback(env);
  assert.equal(receipt.status, 200, receipt.message);
  assert.deepEqual((await callback(env)).data, receipt.data);

  const doc = await call(`${path}/${env.jobId}`);
  assert.equal(doc.data.script.version, 1);
  assert.equal(doc.data.script.acceptedAt, null);
  const provider = { name: "mock", async createJob() { throw new Error("Unexpected generation"); } };
  await assert.rejects(createVideoJob(db, { scriptJobId: env.jobId, scriptVersion: 1 }, { provider, pageId, enqueue: true }), /kịch bản đã chấp nhận/);
  const edited = { ...doc.data.script.draft, title: "Đã chỉnh sửa" };
  const updates = await Promise.all(Array.from({ length: 2 }, () =>
    call(`${path}/${env.jobId}`, { expectedVersion: 1, draft: edited }, { method: "PATCH" })));
  assert.deepEqual(updates.map(({ status }) => status).sort(), [200, 409]);
  const saved = updates.find(({ status }) => status === 200);
  assert.equal(saved.data.script.draft.title, "Đã chỉnh sửa");
  assert.equal(saved.data.script.review, null);
  assert.equal((await call(`${path}/${env.jobId}/accept`, { expectedVersion: 1 }, { role: "REVIEWER" })).status, 409);
  const accept = await call(`${path}/${env.jobId}/accept`, { expectedVersion: 2 }, { role: "REVIEWER" });
  assert.equal(accept.data.script.acceptedBy, emails.REVIEWER);
  assert.equal((await call(`${path}/${env.jobId}`, { expectedVersion: 3, draft: edited }, { method: "PATCH" })).status, 409);
  const generation = await createVideoJob(db, { scriptJobId: env.jobId, scriptVersion: 3, prompt: "Prompt khác" }, { provider, pageId, enqueue: true });
  jobs.push(generation.jobId);
  assert.equal(generation.prompt, edited.prompt);
  assert.equal(generation.params.duration, 8);

  const expiredEnv = await start(approved);
  await db.workflowAttempt.update({ where: { id: expiredEnv.attemptId }, data: { leaseUntil: new Date(0) } });
  const expired = await call(`${path}/${expiredEnv.jobId}`);
  assert.equal(expired.data.error, "VIDEO_SCRIPT_TIMEOUT");
  assert.equal((await callback(expiredEnv)).status, 409);

  const stalePostEnv = await start(approved);
  await db.post.update({ where: { id: approved.id }, data: { contentReview: { groundedSources: [] } } });
  const staleGeneration = await submitQueuedVideo(db, generation.jobId, { provider });
  assert.equal(staleGeneration.status, "FAILED");
  assert.match(staleGeneration.error, /nguồn đã duyệt vừa thay đổi/);
  assert.equal((await callback(stalePostEnv)).data.status, "FAILED");
  assert.equal((await call(`${path}/${stalePostEnv.jobId}`)).data.script, null);

  const checkedPost = await makePost("APPROVED", [goodSource]);
  const staleSourceEnv = await start(checkedPost);
  const acceptEnv = await start(checkedPost);
  assert.equal((await callback(acceptEnv, { post: checkedPost })).data.status, "SUCCEEDED");
  await db.knowledgeDocument.update({ where: { id: goodSource.documentId }, data: { archivedAt: new Date() } });
  assert.equal((await callback(staleSourceEnv, { post: checkedPost })).data.status, "FAILED");
  assert.equal((await call(`${path}/${acceptEnv.jobId}/accept`, { expectedVersion: 1 }, { role: "REVIEWER" })).status, 409);
});
