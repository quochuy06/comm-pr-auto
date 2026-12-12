import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const file = new URL("../../n8n/workflows/huy-07-backup.json", import.meta.url);
const workflow = JSON.parse(readFileSync(file, "utf8"));
const byId = (id) => workflow.nodes.find((node) => node.id === `backup-${id}`);
const now = Date.now();
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
const timestamp = new Date(now).toISOString().replace(/\.\d{3}Z$/, "+00:00");
const manifest = {
  version: 1,
  status: "VERIFIED",
  runId: day,
  startedAt: timestamp,
  finishedAt: timestamp,
  artifacts: ["postgres.dump", "n8n.tar.gz", "media.tar.gz"].map((name) => ({
    name, bytes: 42, sha256: "a".repeat(64),
  })),
};

function runCode(id, json, initial = { runId: day }, deadline = now + 60000) {
  const result = vm.runInNewContext(`(function () { ${byId(id).parameters.jsCode} })()`, {
    $input: { first: () => ({ json }) },
    $: (name) => ({
      first: () => ({
        json: name === "03 Set polling deadline" ? { deadline } : initial,
      }),
    }),
  });
  return JSON.parse(JSON.stringify(result[0].json));
}

test("daily/manual workflow polls the private runner and routes failure to an n8n error", () => {
  assert.equal(workflow.settings.timezone, "Asia/Ho_Chi_Minh");
  assert.deepEqual(byId("schedule").parameters.rule.interval, [
    { field: "days", daysInterval: 1, triggerAtHour: 2, triggerAtMinute: 30 },
  ]);
  assert.equal(byId("manual").type, "n8n-nodes-base.manualTrigger");
  assert.equal(byId("start").parameters.method, "POST");
  assert.equal(byId("start").parameters.sendBody, undefined);
  assert.equal(byId("poll").parameters.method, "GET");
  assert.equal(byId("poll").parameters.options.redirect.redirect.followRedirects, false);
  const next = (id, branch = 0) => workflow.connections[byId(id).name].main[branch][0].node;
  assert.equal(next("running"), byId("wait").name);
  assert.equal(next("wait"), byId("poll").name);
  assert.equal(next("poll"), byId("classify").name);
  assert.equal(next("verified", 1), byId("alert").name);
  assert.equal(byId("alert").type, "n8n-nodes-base.stopAndError");
});

test("running jobs continue polling and errors or mismatched receipts raise an alert", () => {
  const running = { runId: day, status: "RUNNING" };
  assert.deepEqual(runCode("classify", running), running);
  assert.equal(runCode("classify", running, { runId: day }, now - 1).code, "POLL_TIMEOUT");
  assert.equal(runCode("classify", { status: "VERIFIED", runId: "2001-01-01" }).code,
    "RUNNER_UNAVAILABLE_OR_INVALID");
  assert.deepEqual(runCode("classify", { runId: day, status: "FAILED", code: "POSTGRES_DUMP" }),
    { status: "FAILED", code: "POSTGRES_DUMP" });
});

test("verified receipts require current timestamps and all three positive-size SHA-256 entries", () => {
  assert.equal(runCode("classify", manifest).status, "VERIFIED");
  assert.deepEqual(runCode("manifest", { ...manifest, path: "/private" }), {
    status: "VERIFIED",
    runId: day,
    startedAt: timestamp,
    finishedAt: timestamp,
    artifacts: manifest.artifacts,
  });
  assert.equal(runCode("manifest", { ...manifest, finishedAt: "2000-01-01T00:00:00+00:00" }).code,
    "INVALID_MANIFEST");
  assert.equal(runCode("manifest", { ...manifest, artifacts: manifest.artifacts.slice(1) }).code,
    "INVALID_MANIFEST");
  const badFile = { ...manifest.artifacts[0], sha256: "bad" };
  assert.equal(runCode("manifest", { ...manifest, artifacts: [badFile, ...manifest.artifacts.slice(1)] }).code,
    "INVALID_MANIFEST");
});
