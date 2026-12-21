import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { app } from "../src/app.js";
import { tokenHash } from "../src/lib/security.js";
import db from "../src/prisma.js";
import { chunkText, extractText } from "../src/services/documents.js";
import { answerContext } from "../src/services/knowledgeWorkflow.js";
import { embeddingStatus, startEmbedding } from "../src/services/knowledgeIndex.js";
import { retrieveAnswer } from "../src/services/retrieval.js";

const skip = process.env.RUN_DB_TESTS !== "true";
const unit = [1, ...Array(1023).fill(0)];
const other = [0, 1, ...Array(1022).fill(0)];
const same = async texts => texts.map(() => unit);

function fixture(t, pageId = "index-" + randomUUID()) {
  const ids = [], versions = [], actor = "fixture";
  t.after(async () => {
    await db.workflowJob.deleteMany({ where: { kind: "knowledge.embed", entityId: { in: versions } } });
    await db.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await db.knowledgeDocument.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const add = async (texts, { page = pageId, kind = "FAQ", doc, version = 1, approved = true } = {}) => {
    const { id: documentId } = doc || await db.knowledgeDocument.create({ data: { title: randomUUID(), pageId: page, kind } });
    if (!doc) ids.push(documentId);
    const { id: versionId } = await db.knowledgeVersion.create({ data: {
      documentId, version, body: {}, status: approved ? "APPROVED" : "DRAFT", createdBy: actor,
      reviewedBy: approved ? actor : null, reviewedAt: approved ? new Date() : null,
      chunks: { create: texts.map((text, ordinal) => ({ text, ordinal, locator: kind + ordinal })) },
    } });
    versions.push(versionId);
    if (approved) await db.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: versionId } });
    return { pageId: page, documentId, versionId, actor };
  };
  const status = async a => (await embeddingStatus(db, a.pageId, a.documentId))[0];
  const index = async (a, embed = same) => {
    await (await startEmbedding(db, a, embed)).completion;
    return status(a);
  };
  return { pageId, add, index, status };
}

test("HOANG-AI02 indexes existing approved FAQ/PDF/DOCX/TXT chunks and skips identical NFC inputs", { skip }, async t => {
  const { add, status, index } = fixture(t);
  for (const ext of ["pdf", "docx", "txt"]) {
    const bytes = await readFile(new URL("./fixtures/sample." + ext, import.meta.url));
    const chunks = chunkText(await extractText(bytes, ext), "sample." + ext);
    const source = await add(chunks.map(c => c.text), { kind: "UPLOAD" });
    assert.equal((await status(source)).status, "PENDING");
    assert.equal((await index(source)).indexed, chunks.length);
  }
  const a = await add(["Giờ mở cửa".normalize("NFD")]);
  assert.equal((await index(a)).status, "READY");
  const change = text => db.knowledgeChunk.updateMany({ where: { versionId: a.versionId }, data: { text } });
  await change("Giờ mở cửa");
  assert.equal((await status(a)).status, "READY");
  assert.equal((await startEmbedding(db, a, same)).completion, undefined);
  await change("Nội dung đã đổi");
  assert.equal((await status(a)).indexed, 0);
  assert.equal((await index(a)).indexed, 1);
  assert.equal(await db.knowledgeChunkEmbedding.count({ where: { chunk: { versionId: a.versionId } } }), 1);
  const draft = await add(["Tài liệu chờ duyệt"], { approved: false });
  assert.equal((await status(draft)).status, "INACTIVE");
  await assert.rejects(startEmbedding(db, draft, same), e => e.status === 409);
});

test("HOANG-AI02 single claim, hidden errors, retry only missing chunks and reject late vectors", { skip }, async t => {
  const { add, index, status } = fixture(t);
  const a = await add(["A", "B", "C", "D", "E"]);
  const blocked = Promise.withResolvers();
  const first = await startEmbedding(db, a, async texts => {
    if (texts.includes("E")) throw new Error("private");
    await blocked.promise;
    return same(texts);
  });
  try {
    const concurrent = await startEmbedding(db, a, same);
    assert.equal(concurrent.item.status, "PROCESSING");
    assert.equal(concurrent.completion, undefined);
  } finally {
    blocked.resolve();
    await first.completion;
  }
  const failed = await status(a);
  assert.equal(failed.indexed, 4);
  assert.equal(failed.status, "ERROR");
  assert.doesNotMatch(failed.error, /private/);
  const seen = [];
  const ready = await index(a, texts => { seen.push(...texts); return same(texts); });
  assert.equal(ready.status, "READY");
  assert.deepEqual(seen, ["E"]);
  const b = await add(["Nguồn cũ"]);
  await index(b, async texts => {
    await db.knowledgeDocument.update({ where: { id: b.documentId }, data: { archivedAt: new Date() } });
    return same(texts);
  });
  assert.equal((await status(b)).status, "INACTIVE");
  assert.equal(await db.knowledgeChunkEmbedding.count({ where: { chunk: { versionId: b.versionId } } }), 0);
});

test("HOANG-AI03 semantic-only hit, keyword fallback, conflict, scope and version fences", { skip }, async t => {
  const { pageId, add, index } = fixture(t);
  const a = await add(["Quán đóng lúc 21h."]);
  const b = await add(["Gửi xe miễn phí."]);
  const foreign = await add(["Thời gian ngừng phục vụ?"], { page: pageId + "-other" });
  await index(a);
  await index(b, async () => [other]);
  await index(foreign);
  const ask = (question, embed = same, documentId) => retrieveAnswer(db, { question, pageId, documentId }, embed);
  const semantic = await ask("Thời gian ngừng phục vụ?");
  assert.equal(semantic.status, "SUFFICIENT");
  assert.equal(semantic.retrieval.mode, "HYBRID");
  assert.equal(semantic.sources.length, 1);
  const [hit] = semantic.sources;
  assert.equal(hit.pageId, pageId);
  assert.equal(hit.versionId, a.versionId);
  assert.ok(hit.chunkId);
  assert.equal("embedding" in hit, false);
  assert.equal((await ask("Thời gian ngừng phục vụ?", same, foreign.documentId)).status, "INSUFFICIENT");
  const fallback = await ask("Gửi xe miễn phí?", async () => [[0]]);
  assert.equal(fallback.retrieval.mode, "KEYWORD");
  assert.equal(fallback.retrieval.reason, "EMBEDDING_UNAVAILABLE");
  assert.equal(fallback.sources[0].documentId, b.documentId);
  const c = await add(["Quán đóng lúc 20h."]);
  const conflict = await ask("Quán đóng lúc nào?");
  assert.equal(conflict.status, "CONFLICT");
  assert.equal(conflict.answer, null);
  assert.equal(conflict.retrieval.reason, "PARTIAL_INDEX");
  assert.equal((await ask("Quán đóng lúc nào?", same, c.documentId)).sources[0].versionId, c.versionId);
  const replaced = await ask("Thời gian ngừng phục vụ?", async texts => {
    await add(["Mẫu mới"], { doc: { id: a.documentId }, version: 2 });
    return same(texts);
  }, a.documentId);
  assert.equal(replaced.status, "INSUFFICIENT");
  await assert.rejects(startEmbedding(db, a, same), e => e.status === 409);
  await db.knowledgeDocument.update({ where: { id: b.documentId }, data: { deletedAt: new Date() } });
  assert.equal((await ask("Gửi xe miễn phí?")).status, "INSUFFICIENT");
});

test("HOANG-AI02/03 API checks roles, Page, version, and blocks auto-use when embeddings fail", { skip }, async t => {
  const page = "991" + Date.now(), { add, index } = fixture(t, page);
  const saved = { FACEBOOK_PAGE_ID: page, FACEBOOK_PAGE_ACCESS_TOKEN: "test-only",
    FACEBOOK_GRAPH_API_VERSION: "v23.0", HYBRID_AI_TOKEN: "" };
  const old = Object.fromEntries(Object.keys(saved).map(k => [k, process.env[k]]));
  const users = [], cookies = {};
  let server;
  try {
    Object.assign(process.env, saved);
    for (const role of ["ADMIN", "EDITOR", "REVIEWER"]) {
      const token = randomUUID();
      const user = await db.user.create({ data: { email: randomUUID() + "@test.invalid", role, name: role,
        passwordHash: "unused", sessions: { create: { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 60000) } } } });
      users.push(user.id);
      cookies[role] = "comm_session=" + token;
    }
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const request = async (path, role, body) => fetch("http://127.0.0.1:" + server.address().port + "/api/" + path, {
      method: body ? "POST" : "GET", headers: { Cookie: cookies[role] || "", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const question = "Quán mở cửa lúc nào?";
    const a = await add(["Quán mở cửa từ 7h."]);
    await index(a);
    const context = await answerContext(db, { question, pageId: page });
    assert.equal(context.retrieval.reason, "EMBEDDING_UNAVAILABLE");
    assert.equal(context.status, "INSUFFICIENT");
    assert.deepEqual(context.sources, []);
    const post = "knowledge/documents/" + a.documentId + "/embeddings";
    const body = { versionId: a.versionId };
    assert.equal((await request("knowledge/embeddings")).status, 401);
    assert.equal((await request("knowledge/embeddings", "REVIEWER")).status, 200);
    assert.equal((await request(post, "REVIEWER", body)).status, 403);
    assert.equal((await request(post, "ADMIN", body)).status, 202);
    assert.equal((await request(post, "EDITOR", body)).status, 202);
    assert.equal((await request(post, "EDITOR", { versionId: "old" })).status, 409);
    assert.equal((await request(post + "?pageId=invalid", "ADMIN", body)).status, 404);
    assert.equal((await request("retrieval/answer", "EDITOR", { question, pageId: "other" })).status, 404);
    const result = await request("retrieval/answer", "EDITOR", { question, documentId: a.documentId });
    assert.equal((await result.json()).data.sources[0].versionId, a.versionId);
    process.env.FACEBOOK_PAGE_ID = "";
    assert.equal((await request("knowledge/embeddings?pageId=" + page, "EDITOR")).status, 404);
    assert.equal((await request("retrieval/answer", "EDITOR", { question, pageId: page })).status, 404);
    const local = await request("retrieval/answer", "EDITOR", { question, documentId: a.documentId });
    assert.equal((await local.json()).data.status, "INSUFFICIENT");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.user.deleteMany({ where: { id: { in: users } } });
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("a failed initial index never promotes a keyword preview to automatic workflow evidence", { skip }, async t => {
  const { add, index } = fixture(t);
  const source = await add(["Gửi xe miễn phí."]);
  const input = { pageId: source.pageId, documentId: source.documentId, question: "Phí gửi xe?" };
  assert.equal((await answerContext(db, input)).status, "SUFFICIENT");
  const failed = await index(source, async () => { throw new Error("offline"); });
  assert.equal(failed.status, "ERROR");
  const preview = await retrieveAnswer(db, input);
  assert.equal(preview.status, "SUFFICIENT");
  assert.equal(preview.retrieval.mode, "KEYWORD");
  const workflow = await answerContext(db, input);
  assert.equal(workflow.status, "INSUFFICIENT");
  assert.equal(workflow.retrieval.reason, "INDEX_FAILED");
  assert.deepEqual(workflow.sources, []);
  assert.equal(workflow.answer, null);
});

test("HOANG-AI03 Vietnamese accents, paraphrases and Page fences with a stronger foreign match", { skip }, async t => {
  const { pageId, add, index } = fixture(t);
  const faq = JSON.parse(await readFile(new URL("./fixtures/hybrid-ai/HOANG-AI03.json", import.meta.url)));
  const docs = {};
  for (const key of ["hours", "parking", "foreign"]) {
    const { question, answer } = faq[key];
    docs[key] = await add([question + "\n" + answer], { page: key === "foreign" ? pageId + "-other" : pageId });
    await index(docs[key], async () => [key === "parking" ? other : unit]);
  }
  // Uninformative, orthogonal query vectors exercise lexical matching independently
  // of model weights. The live check uses BGE-M3 on these same inputs.
  const orthogonal = [0, 0, 1, ...Array(1021).fill(0)];
  for (const { id, text, source, document } of faq.queries) {
    const result = await retrieveAnswer(db, { question: text, pageId, documentId: docs[document]?.documentId },
      async () => [orthogonal]);
    assert.equal(result.status, source ? "SUFFICIENT" : "INSUFFICIENT", id);
    assert.equal(result.retrieval.total, document ? 0 : 2, id);
    assert.ok(result.sources.every(s => s.pageId === pageId && s.documentId !== docs.foreign.documentId), id);
    if (source) {
      const [hit] = result.sources;
      assert.equal(hit.versionId, docs[source].versionId, id);
      assert.ok(hit.excerpt.includes(faq[source].answer), id);
      assert.equal(hit.version, 1);
    } else {
      assert.deepEqual(result.sources, [], id);
      assert.equal(result.answer, null, id);
    }
  }
});
