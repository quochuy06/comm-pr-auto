import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFacebookClient, FacebookError } from "../src/services/facebook.js";
import { menuAttachments } from "../src/services/messengerMenu.js";

const config = { pageId: "123", version: "v26.0", token: "fixture" };
const mock = async t => {
  const root = await mkdtemp(join(tmpdir(), "messenger-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "media"));
  const bytes = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(512)]);
  const name = "hien-menu-" + createHash("sha256").update(bytes).digest("hex").slice(0, 10) + ".png";
  const path = join(root, "media", name);
  await writeFile(path, bytes);
  const imageUrl = "https://top2lowcode.io.vn/media/" + name;
  const client = (run, pageId = "123", cache = menuAttachments(root)) =>
    createFacebookClient({ ...config, pageId }, run, undefined, cache);
  return { client, path, root, bytes, imageUrl };
};

test("upload once per Page and exact menu, share concurrent requests and reuse after restart", async t => {
  const { client, root, imageUrl, bytes, path } = await mock(t);
  const cache = menuAttachments(root);
  const calls = [], ids = [];
  async function run(url, { body }) {
    if (url.endsWith("/message_attachments")) {
      calls.push(url);
      const file = body.get("filedata");
      assert.equal(file.type, "image/png");
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
      assert.deepEqual(JSON.parse(body.get("message")), { attachment: { type: "image", payload: { is_reusable: true } } });
      return Response.json({ attachment_id: String(calls.length) });
    }
    const payload = JSON.parse(body.get("message"));
    assert.ok(!payload.text && !payload.attachment.payload.url);
    ids.push(payload.attachment.payload.attachment_id);
    return Response.json({ message_id: "out", recipient_id: JSON.parse(body.get("recipient")).id });
  }
  await Promise.all(["123", "123"].map((page, index) => client(run, page, cache).sendMessage(String(600+index), { imageUrl })));
  await client(run).sendMessage("690", { imageUrl });
  await client(run, "456").sendMessage("690", { imageUrl });
  assert.deepEqual(ids, ["1","1","1","2"]);
  await writeFile(path, Buffer.from("substituted content"));
  await assert.rejects(client(run).sendMessage("690", { imageUrl }), e => e instanceof FacebookError && !e.uncertain);
  assert.equal(calls.length, 2);
  assert.equal(ids.length, 4);
});

test("no message on failed upload, no retry after rejection or lost acknowledgement", async t => {
  const { client, imageUrl } = await mock(t);
  let uploads = 0, posts = 0;
  const send = () => client(async url => {
    if (url.endsWith("/message_attachments")) {
      uploads++;
      if (uploads === 1) throw Error("fixture-secret");
      if (uploads === 2) return Response.json({ attachment_id: "bogus" });
      return Response.json({ attachment_id: "88" });
    }
    if (++posts === 1) return Response.json({ error: { code: 100, error_subcode: 2018, message: "fixture-secret" } }, { status: 400 });
    throw Error("fixture-secret");
  }).sendMessage("789", { imageUrl });
  for (const expected of [1,2]) {
    await assert.rejects(send(), e => !e.uncertain && !e.message.includes("fixture-secret"));
    assert.deepEqual([uploads,posts], [expected,0]);
  }
  await assert.rejects(send(), e => !e.uncertain && /2018/.test(e.message) && !e.message.includes("fixture-secret"));
  assert.deepEqual([uploads,posts], [3,1]);
  await assert.rejects(send(), e => e.uncertain);
  assert.deepEqual([uploads,posts], [4,2]);
  await assert.rejects(send(), e => e.uncertain);
  assert.deepEqual([uploads,posts], [4,3]);
});

test("light inbox fetch uses one limited page and exposes only the highest usage", async () => {
  const calls = [];
  const client = createFacebookClient(config, async (url, opts) => {
    calls.push([url,opts.method]);
    const headers = calls.length === 1 ? {
      "x-business-use-case-usage": JSON.stringify({ secret_id: [{call_count:37,total_time:52,total_cputime:19}] }),
      "x-page-usage": JSON.stringify({call_count:44}),
    } : { "x-page-usage": "broken" };
    return Response.json({ data: [{ messages: { data: [{ id: "m" }] } }], paging: { next: "unused" } }, { headers });
  });
  assert.deepEqual(await client.recentInbox(), { messages: [{ id: "m" }], usagePercent: 52 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "GET");
  assert.match(calls[0][0], /messages\.limit\(3\).*limit=5$/);
  assert.equal((await client.recentInbox()).usagePercent, null);
});
