import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFacebookClient } from "../src/services/facebook.js";
import { importedTopic, saveFacebookPreview } from "../src/services/facebookPreview.js";
import db from "../src/prisma.js";

const pageId = "123";
const remote = { id: "123_91", from: { id: pageId }, full_picture: "https://scontent.xx.fbcdn.net/v/image.jpg?sig=transient" };
const photo = Buffer.concat([Buffer.from([255, 216]), Buffer.alloc(320), Buffer.from([255, 217])]);
async function directory(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "page-preview-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("discovery can request full_picture by GET without changing reconciliation", async () => {
  const fields = [];
  const client = createFacebookClient({ pageId, token: "unit", version: "v26.0" }, async (url, options) => {
    assert.equal(options.method, "GET");
    fields.push(new URL(url).searchParams.get("fields").split(","));
    return new Response(JSON.stringify({ data: [] }));
  });
  await client.publishedPosts();
  await client.publishedPosts({ includePreview: true });
  assert.ok(!fields[0].includes("full_picture") && fields[1].includes("full_picture"));
});

test("foreign posts and untrusted URLs never trigger a download", async () => {
  for (const change of [
    { from: { id: "456" } }, { id: "456_91" }, { id: "123_bad" }, { full_picture: null },
    ...["http://s.fbcdn.net/p", "https://fbcdn.net.example.org/p", "https://badfbcdn.net/p",
      "https://user@s.fbcdn.net/p", "https://s.fbcdn.net:82/p", "/example"].map(full_picture => ({ full_picture })),
  ]) assert.equal(await saveFacebookPreview({}, "1", pageId, { ...remote, ...change }, { get: assert.fail }), false);
});

test("invalid bytes, oversize data and a lost claim leave no files", async t => {
  const dir = await directory(t);
  let writes = 0;
  const tx = { post: { findFirst: async () => ({ id: "1" }), updateMany: async () => { writes++; return { count: 0 }; } } };
  for (const data of [Buffer.from("bad"), Buffer.alloc(300), Buffer.alloc(6 * 1024 * 1024 + 1, 255), photo]) {
    assert.equal(await saveFacebookPreview(tx, "1", pageId, remote, { dir, get: async (url, opts) => {
      assert.equal(url, remote.full_picture);
      assert.equal(opts.maxRedirects, 0);
      assert.equal(opts.headers, undefined);
      return { data };
    } }), false);
  }
  assert.equal(writes, 1);
  assert.deepEqual(await readdir(dir), []);
});

test("only a matching imported publication gets one local preview without changing review or schedule",
  { skip: process.env.RUN_DB_TESTS !== "true" }, async t => {
    const dir = await directory(t);
    const publishedAt = new Date();
    const item = await db.post.create({ data: { topic: importedTopic, status: "PUBLISHED", publishedAt,
      schedule: { create: { status: "PUBLISHED", target: "FACEBOOK", pageId, externalPostId: remote.id,
        publishedAt, scheduledAt: publishedAt, contentHash: "test" } } }, include: { schedule: true } });
    t.after(() => db.post.delete({ where: { id: item.id } }));
    const run = (id = remote.id) => saveFacebookPreview(db, item.id, pageId, { ...remote, id }, { dir, get: async () => ({ data: photo }) });
    assert.equal(await run("123_92"), false);
    const results = await Promise.all([run(), run()]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await run(), false);
    const changed = await db.post.findUnique({ where: { id: item.id }, include: { schedule: true } });
    assert.equal(changed.imageStatus, "VERIFIED");
    assert.equal(changed.imageReviewStatus, "NOT_REVIEWED");
    assert.equal(changed.status, "PUBLISHED");
    assert.deepEqual(changed.schedule, item.schedule);
    assert.match(changed.bannerUrl, /^\/media\/[0-9a-f-]+\.jpg$/);
    assert.equal((await readdir(dir)).length, 1);
    assert.deepEqual(await readFile(path.join(dir, path.basename(changed.bannerUrl))), photo);
  });
