import assert from "node:assert/strict";
import test from "node:test";
import { startAdviceWorker, wakeAdviceWorker } from "../src/services/adviceWorker.js";
import { processFacebookEvents } from "../src/services/facebookCommunity.js";

function fixture(t) {
  const old = process.env;
  process.env = { ...old, REPLY_ADVICE_ENABLED: "true", BACKGROUND_JOBS_ENABLED: "true",
    FACEBOOK_PAGE_ID: "123", FACEBOOK_PAGE_ACCESS_TOKEN: "test-only", FACEBOOK_GRAPH_API_VERSION: "v23.0" };
  t.after(() => { process.env = old; });
  const state = { rows: [], pending: null, jobs: [], analysis: "PENDING", calls: [] };
  const db = {
    automationChannel: { findMany: async ({ where }) => {
      state.scope = where;
      return [{ channel: "MESSENGER", version: 1, updatedAt: new Date() }];
    } },
    replyDecision: { findFirst: async ({ where }) => {
      state.sendScope = where;
      return state.pending;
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
    gateAdvice: async () => { calls.push("gate"); f.rows = []; f.pending = { id: "approved" }; },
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
  f.pending = { id: "after-stop" };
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
  f.pending = { id: "decision" };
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
