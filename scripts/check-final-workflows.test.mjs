import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function checkout(t) {
  const copy = mkdtempSync(join(tmpdir(), "workflow-check-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  mkdirSync(join(copy, "scripts"));
  mkdirSync(join(copy, "n8n"));
  for (const path of ["scripts/check-final-workflows.mjs", "n8n/deployment-ids.json",
    "n8n/FINAL_EVIDENCE.md", "n8n/FINAL_INTEGRATION.md", "n8n/workflows"]) {
    cpSync(new URL("../" + path, import.meta.url), join(copy, path), { recursive: true });
  }
  const run = () => spawnSync(process.execPath, ["scripts/check-final-workflows.mjs"],
    { cwd: copy, encoding: "utf8" });
  const change = (file, edit) => {
    const path = join(copy, "n8n", file);
    const text = readFileSync(path, "utf8");
    writeFileSync(path, edit(text));
  };
  return { run, change };
}

test("the integration inventory covers the diagram and all historical execution rows", t => {
  const { run } = checkout(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const { inventory, webhookCount, scheduleCount } = JSON.parse(result.stdout);
  assert.deepEqual([inventory.length, webhookCount, scheduleCount], [28, 22, 16]);
  assert.ok(inventory.every(row => row.nodes > 0 && /^[a-f0-9]{64}$/.test(row.sha256)));
});

for (const [name, edit, reason] of [
  ["duplicate node", w => { w.nodes[1].name = w.nodes[0].name; }, /Duplicate node name/],
  ["orphan source", w => { w.connections.orphan = { main: [] }; }, /Unknown edge source/],
  ["broken target", w => { Object.values(w.connections)[0].main[0][0].node = "missing"; }, /Unknown edge target/],
  ["missing authentication", w => {
    delete w.nodes.find(n => n.type.endsWith(".webhook")).parameters.authentication;
  }, /headerAuth/],
]) {
  test("rejects " + name, t => {
    const { change, run } = checkout(t);
    change("workflows/hoang-05-answer-draft.json", text => {
      const workflow = JSON.parse(text);
      edit(workflow);
      return JSON.stringify(workflow);
    });
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  });
}
for (const [file, original, reason] of [
  ["deployment-ids.json", "commPRAnswer01", /deployment ID/],
  ["FINAL_EVIDENCE.md", "[HOANG-WF05]", /execution evidence/],
  ["FINAL_INTEGRATION.md", "[HOANG-WF05 ", /diagram/],
]) {
  test("rejects mismatched handoff in " + file, t => {
    const { change, run } = checkout(t);
    change(file, text => text.replace(original, "changed"));
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  });
}
