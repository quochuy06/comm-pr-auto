import assert from "node:assert/strict";
import test from "node:test";
import { startAdviceWorker, wakeAdviceWorker } from "../src/services/adviceWorker.js";
import { processFacebookEvents } from "../src/services/facebookCommunity.js";

function fixture(t) {
  const old = process.env;
  process.env = { ...old, REPLY_ADVICE_ENABLED: "true", BACKGROUND_JOBS_ENABLED: "true",
    FACEBOOK_PAGE_ID: "123", FACEBOOK_PAGE_ACCESS_TOKEN: "test-only", FACEBOOK_GRAPH_API_VERSION: "v23.0" };
  t.after(() => { process.env = old; });
  const state = { rows: [], pending: null, jobs: [], analysis: "PENDING", calls: [], scans: 0 };
  const db = {
    automationChannel: { findMany: async ({ where }) => {
      state.scope = where;
      state.scans++;
      return ["MESSENGER", "COMMENT"].map(channel => ({ channel, version: 1, updatedAt: new Date() }));
    } },
    replyDecision: { findFirst: async ({ where }) => {
      state.sendScope = where;
      if (state.pending && where.channel.in.includes(state.pending.channel)) return state.pending;
      return null;
    } },
    adviceInbound: { findMany: async () => state.rows.slice(), findFirst: async () => state.other },
    workflowJob: { findMany: async () => state.jobs },
    comment: { findMany: async () => state.analysis === "DONE" ? [{ id: "c" }] : [] },
  };
  const handlers = Object.fromEntries(["classifyAdvice", "routeAdvice", "gateAdvice", "sendAdvice"]
    .map(name => [name, async (_, ...args) => { state.calls.push([name, ...args]); }]));
  state.db = db;
  state.start = (overrides = {}) => {
    Object.assign(handlers, overrides);
    state.stop = startAdviceWorker(db, { handlers, schedule: tick => {
      state.tick = tick;
      return { unref() {} };
    } });
    t.after(state.stop);
    return state.tick();
  };
  return state;
}

test("a Messenger webhook wakes the worker after commit and ready steps need no timer gaps", async t => {
  const f = fixture(t);
  const calls = [];
  const row = { id: "new", channel: "MESSENGER", stage: "CLASSIFY" };
  let committed = false;
  Object.assign(f.db, {
    facebookEvent: {
      findMany: async () => [{ id: "event", pageId: "123", payload: { type: "MESSENGER", inboundId: "in" } }],
      updateMany: async () => ({ count: 1 }),
      update: async () => {},
    },
    $transaction: async callback => {
      await callback({
        $queryRaw: async () => {},
        facebookAutomation: { findUnique: async () => null },
        automationChannel: { findUnique: async () => ({ mode: "AUTO", version: 1, updatedAt: new Date(0) }) },
        adviceInbound: { upsert: async () => { f.rows = [row]; return { mode: "AUTO" }; } },
      });
      committed = true;
    },
  });
  await f.start({
    classifyAdvice: async () => { calls.push(committed ? "classify" : "too early"); row.stage = "ROUTE"; },
    routeAdvice: async () => { calls.push("route"); row.stage = "REVIEW"; },
    gateAdvice: async () => { calls.push("gate"); f.rows = []; f.pending = { id: "approved", channel: "MESSENGER" }; },
    sendAdvice: async () => { calls.push("send"); f.pending = null; },
  });
  await processFacebookEvents(f.db, { client: {
    pageId: "123", incomingMessage: async id => ({
      id, from: { id: "456" }, to: { data: [{ id: "123" }] },
      message: "Cho mình xin menu với ạ", created_time: new Date().toISOString(),
    }),
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["classify", "route", "gate", "send"]);
  await f.stop();
  f.pending = { id: "after-stop", channel: "MESSENGER" };
  wakeAdviceWorker(f.db);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 4);
});

test("the next immediate step rechecks runtime flags before taking action", async t => {
  const f = fixture(t);
  const row = { id: "m", channel: "MESSENGER", stage: "CLASSIFY" };
  f.rows = [row];
  await f.start({
    classifyAdvice: async () => { row.stage = "ROUTE"; process.env.REPLY_ADVICE_ENABLED = "false"; },
  });
  assert.equal(row.stage, "ROUTE");
  assert.deepEqual(f.calls, []);
});

test("AUTO worker serializes a tick, scopes by Page and version, and only sends approved decisions", async t => {
  const f = fixture(t);
  const row = { id: "request", channel: "MESSENGER", stage: "CLASSIFY" };
  f.rows = [row];
  await Promise.all([f.start(), f.tick(), f.tick()]);
  assert.equal(f.scope.pageId, "123");
  assert.equal(f.scope.mode, "AUTO");
  assert.equal(f.sendScope.advice.is.OR[0].configVersion, 1);
  assert.equal(f.sendScope.status, "APPROVED");
  assert.equal(f.sendScope.decision, "READY_TO_SEND");
  assert.equal(f.sendScope.sendStatus, "PENDING");
  row.stage = "ROUTE";
  await f.tick();
  row.stage = "REVIEW";
  row.answerJobId = "job";
  f.jobs = [{ id: "job", createdAt: new Date() }];
  await f.tick();
  f.jobs = [];
  await f.tick();
  f.pending = { id: "decision", channel: "MESSENGER" };
  await f.tick();
  await f.stop();
  await f.tick();
  assert.deepEqual(f.calls, [["classifyAdvice", "request", "MESSENGER"], ["routeAdvice", "request"],
    ["gateAdvice", "request"], ["sendAdvice", "decision"]]);
});

test("Comment analysis, disabled AI and pending classification are respected", async t => {
  const f = fixture(t);
  const row = { id: "test", stage: "COMMENT_TRIAGE", channel: "COMMENT", commentId: "c" };
  f.rows = [row];
  await f.start();
  f.analysis = "DONE";
  process.env.REPLY_ADVICE_ENABLED = "false";
  await f.tick();
  process.env.REPLY_ADVICE_ENABLED = "true";
  row.route = { classificationPending: true };
  await f.tick();
  row.route = null;
  await f.tick();
  assert.deepEqual(f.calls, [["classifyAdvice", "test", "COMMENT"]]);
});

test("a full batch of unprocessed comments does not stall Messenger", async t => {
  const f = fixture(t);
  f.rows = Array.from({ length: 20 }, (_, i) => ({
    id: String(i), stage: "COMMENT_TRIAGE", channel: "COMMENT", commentId: "comment-" + i,
  }));
  f.other = { id: "inbox", stage: "CLASSIFY", channel: "MESSENGER" };
  await f.start();
  assert.deepEqual(f.calls, [["classifyAdvice", "inbox", "MESSENGER"]]);
});

const settle = () => new Promise(resolve => setImmediate(resolve));

test("a slow Meta comment does not block Messenger, double-send, spin or outlive stop", async t => {
  const f = fixture(t);
  const comment = Promise.withResolvers(), message = Promise.withResolvers();
  const row = { id: "new", channel: "MESSENGER", stage: "CLASSIFY" };
  f.pending = { id: "slow-comment", channel: "COMMENT" };
  const first = f.start({
    classifyAdvice: async (_, id) => { f.calls.push(id); row.stage = "ROUTE"; },
    routeAdvice: async () => { f.calls.push("route"); row.stage = "REVIEW"; },
    gateAdvice: async () => {
      f.calls.push("gate");
      f.rows = [];
      f.pending = { id: "new-message", channel: "MESSENGER" };
    },
    sendAdvice: async (_, id) => {
      f.calls.push(id);
      if (id === "slow-comment") {
        f.pending = { id: "second-comment", channel: "COMMENT" };
        await comment.promise;
      } else {
        f.pending = { id: "second-message", channel: "MESSENGER" };
        await message.promise;
      }
    },
  });
  try {
    await settle();
    assert.deepEqual(f.calls, ["slow-comment"]);
    f.rows = [{ id: "next-comment", channel: "COMMENT", stage: "COMMENT_TRIAGE", commentId: "c" }, row];
    f.analysis = "DONE";
    wakeAdviceWorker(f.db);
    await settle();
    assert.deepEqual(f.calls, ["slow-comment", "new", "route", "gate", "new-message"]);
    const scans = f.scans;
    wakeAdviceWorker(f.db);
    void f.tick();
    await settle();
    assert.equal(f.scans, scans);
    let stopped = false;
    const stop = f.stop().then(() => { stopped = true; });
    message.resolve();
    await settle();
    assert.equal(stopped, false);
    comment.resolve();
    await Promise.all([first, stop]);
    assert.equal(stopped, true);
    wakeAdviceWorker(f.db);
    await f.tick();
    assert.equal(f.calls.length, 5);
  } finally {
    comment.resolve();
    message.resolve();
  }
});

test("Messenger goes first, but neither channel can bypass the serial local model guard", async t => {
  const f = fixture(t);
  f.analysis = "DONE";
  const comment = { id: "comment", channel: "COMMENT", stage: "COMMENT_TRIAGE", commentId: "c" };
  const message = { id: "message", channel: "MESSENGER", stage: "CLASSIFY" };
  f.rows = [comment, message, { id: "busy", channel: "COMMENT", stage: "REVIEW", answerJobId: "ai" }];
  f.jobs = [{ id: "ai", createdAt: new Date() }];
  await f.start();
  assert.deepEqual(f.calls, []);
  f.rows.pop();
  comment.route = { classificationPending: true };
  comment.updatedAt = new Date();
  await f.tick();
  assert.deepEqual(f.calls, []);
  comment.route = null;
  await f.tick();
  assert.deepEqual(f.calls, [["classifyAdvice", "message", "MESSENGER"]]);
});

test("prepare one more Messenger draft during delivery, but wait to gate and send it", async t => {
  const f = fixture(t);
  const network = Promise.withResolvers();
  const second = { id: "second", channel: "MESSENGER", stage: "CLASSIFY" };
  f.rows = [second, { ...second, id: "third" }];
  f.pending = { id: "first", channel: "MESSENGER" };
  const first = f.start({
    sendAdvice: async (_, id) => { f.calls.push(id); f.pending = null; await network.promise; },
    classifyAdvice: async (_, id) => { f.calls.push(id); second.stage = "ROUTE"; },
    routeAdvice: async () => { f.calls.push("draft"); second.stage = "REVIEW"; },
    gateAdvice: async () => { f.calls.push("gate"); f.rows = []; f.pending = { ...second }; },
  });
  try {
    await settle();
    await f.tick();
    assert.deepEqual(f.calls, ["first", "second", "draft"]);
  } finally {
    network.resolve();
    await first;
  }
  await f.tick();
  assert.deepEqual(f.calls, ["first", "second", "draft", "gate", "second"]);
});
