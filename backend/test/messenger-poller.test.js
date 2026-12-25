import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/prisma.js";
import { createMessengerPoller } from "../src/services/messengerPoller.js";
import { ingestInboxMessage } from "../src/services/facebookAutomation.js";
import { listReplyDecisions } from "../src/services/replyDecisions.js";

const initial = Date.now();
const pageId = "81923044011";
const message = (id, overrides = {}) => ({
  id, message: "menu", from: { id: "2719" }, to: { data: [{ id: pageId }] },
  created_time: new Date(initial).toISOString(), ...overrides,
});

function fixture(t) {
  const env = process.env;
  process.env = { ...env, BACKGROUND_JOBS_ENABLED: "true", REPLY_ADVICE_ENABLED: "true", MESSENGER_RECENT_POLL_MS: "3000" };
  t.after(() => { process.env = env; });
  const state = { calls: [], events: [], mode: "AUTO", at: initial, messages: [] };
  const client = {
    pageId,
    async inbox() {
      state.calls.push("full");
      return { messages: state.messages, complete: true };
    },
    async recentInbox() {
      state.calls.push("recent");
      if (state.error) throw state.error;
      return { messages: state.messages, usagePercent: state.usage ?? null };
    },
  };
  const db = {
    facebookAutomation: { findUnique: async () => null },
    automationChannel: { findUnique: async ({ where }) => {
      assert.deepEqual(where.pageId_channel, { pageId, channel: "MESSENGER" });
      return { mode: state.mode, version: 1, updatedAt: new Date(0) };
    } },
    adviceInbound: { upsert: async ({ create }) => {
      state.events.push(["queue", create.remoteId, create.pageId, create.stage]);
      return { mode: state.mode };
    } },
    $queryRaw: async () => {},
    $transaction: async callback => {
      const result = await callback(db);
      state.events.push("committed");
      return result;
    },
  };
  const poll = createMessengerPoller(db, {
    clientFactory: () => client, now: () => state.at,
    stopped: () => state.stopped, wake: () => state.events.push("wake"),
  });
  state.tick = ms => { state.at = initial + ms; return poll(); };
  return Object.assign(state, { client, db });
}

test("recent Messenger reads are opt-in, AUTO-only, bounded and backed by full sweeps", async t => {
  const f = fixture(t);
  process.env.MESSENGER_RECENT_POLL_MS = "1";
  for (const ms of [0, 100, 2999, 3000, 5999, 6000, 60000]) await f.tick(ms);
  assert.deepEqual(f.calls, ["full", "recent", "recent", "full"]);
  f.mode = "SEMI_AUTO";
  await f.tick(63000);
  await f.tick(66000);
  assert.deepEqual(f.calls.slice(4), ["full"]);
  f.mode = "OFF";
  await f.tick(78000);
  f.mode = "AUTO";
  process.env.REPLY_ADVICE_ENABLED = "false";
  await f.tick(93000);
  assert.equal(f.calls.length, 5);
  process.env.REPLY_ADVICE_ENABLED = "true";
  delete process.env.MESSENGER_RECENT_POLL_MS;
  for (const ms of [108000, 111000, 122999, 123000]) await f.tick(ms);
  assert.deepEqual(f.calls.slice(5), ["full", "full"]);
  process.env.BACKGROUND_JOBS_ENABLED = "false";
  await f.tick(138000);
  assert.equal(f.calls.length, 7);
});

test("one discovery per recent message, wake after commit, no stale, other-Page or echo advice", async t => {
  const f = fixture(t);
  f.messages = [message("first")];
  await f.tick(0);
  f.messages = [
    message("first"), message("second"), message("second"),
    message("other", { to: { data: [{ id: "other" }] } }),
    message("echo", { from: { id: pageId } }),
    message("old", { created_time: new Date(initial - 300000).toISOString() }),
  ];
  await Promise.all([f.tick(3000), f.tick(3000)]);
  await f.tick(6000);
  assert.deepEqual(f.calls, ["full", "recent", "recent"]);
  assert.deepEqual(f.events, ["first", "second"].flatMap(id => [
    ["queue", id, pageId, "CLASSIFY"], "committed", "wake",
  ]));
});

test("slow Meta reads never overlap or enqueue after stop", async t => {
  const f = fixture(t);
  await f.tick(0);
  const { resolve, promise } = Promise.withResolvers();
  f.client.recentInbox = () => { f.calls.push("recent"); return promise; };
  const pending = f.tick(3000);
  await new Promise(done => setImmediate(done));
  await f.tick(60000);
  assert.deepEqual(f.calls, ["full", "recent"]);
  f.stopped = true;
  resolve({ messages: [message("shutdown")] });
  await pending;
  await f.tick(120000);
  assert.equal(f.events.length, 0);
  assert.equal(f.calls.length, 2);
});

test("read cooldown protects both schedules after high usage, a rate limit or repeated errors", async t => {
  const f = fixture(t);
  await f.tick(0);
  f.usage = 50;
  f.messages = [message("arrived")];
  await f.tick(3000);
  assert.equal(f.events.at(-1), "wake");
  await f.tick(62000);
  assert.equal(f.calls.length, 2);
  await f.tick(63000);
  f.error = { metadata: { graphCode: 613 } };
  await f.tick(66000);
  await f.tick(125999);
  assert.deepEqual(f.calls, ["full", "recent", "full", "recent"]);
  await f.tick(126000);
  f.error = new Error("unavailable");
  await f.tick(129000);
  await f.tick(143999);
  await f.tick(144000);
  await f.tick(173999);
  assert.deepEqual(f.calls.slice(4), ["full", "recent", "recent"]);
  f.error = null;
  f.usage = 0;
  await f.tick(174000);
  await f.tick(177000);
  assert.deepEqual(f.calls.slice(7), ["recent", "recent"]);
});

test("Messenger poll and webhook share one inbound, list exposes timestamps only", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async t => {
  const f = fixture(t);
  const remoteId = randomUUID();
  const input = message(remoteId);
  const page = { pageId, channel: "MESSENGER" };
  const config = await prisma.automationChannel.create({ data: { ...page, mode: "AUTO", updatedAt: new Date(initial - 1000) } });
  t.after(async () => {
    await prisma.replyDecision.deleteMany({ where: { ...page, inboundId: remoteId } });
    await prisma.adviceInbound.deleteMany({ where: { ...page, remoteId } });
    await prisma.automationChannel.delete({ where: { id: config.id } });
  });
  const poll = createMessengerPoller(prisma, { clientFactory: () => f.client, now: () => f.at });
  await poll();
  f.at += 3000;
  f.messages = [input];
  await Promise.all([poll(), ingestInboxMessage(prisma, input, pageId)]);
  const rows = await prisma.adviceInbound.findMany({ where: { ...page, remoteId } });
  assert.equal(rows.length, 1);
  const { id, createdAt, incomingAt } = rows[0];
  await prisma.replyDecision.create({ data: {
    ...page, mode: "AUTO", decision: "NEEDS_HUMAN", inboundId: remoteId, inboundText: "menu", adviceKey: id,
  } });
  const [item] = await listReplyDecisions(prisma, page);
  assert.deepEqual(item.advice, { createdAt, incomingAt });
});
