// Offline inventory. No n8n credentials, environment variables or network access.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const root = new URL("../n8n/", import.meta.url);
const read = name => readFileSync(new URL(name, root));
const ids = JSON.parse(read("deployment-ids.json"));
const files = readdirSync(new URL("workflows/", root)).filter(f => f.endsWith(".json")).sort();
assert.deepEqual(Object.keys(ids).sort(), files, "Deployment ID map differs from workflow directory");
assert.equal(new Set(Object.values(ids)).size, files.length, "Duplicate workflow ID");
const pending = new Set(["hoang", "huy", "bao", "phuc"].flatMap(owner =>
  Array.from({ length: 7 }, (_, i) => owner + "-0" + (i + 1))));
const routes = new Set();
const diagram = read("FINAL_INTEGRATION.md").toString().split("```mermaid")[1]?.split("```")[0];
const evidence = read("FINAL_EVIDENCE.md").toString();
assert.ok(diagram, "Missing integration diagram");
const labels = [...diagram.matchAll(/\[([A-Z]+-WF\d{2})\s/g)].map(match => match[1]);
assert.equal(labels.length, files.length, "Expected one diagram label per workflow");
let schedules = 0;
const inventory = files.map(file => {
  const [owner, number] = file.split("-");
  assert.ok(pending.delete(owner + "-" + number), "Unexpected member or duplicate number for " + file);
  assert.ok(typeof ids[file] === "string" && ids[file].trim(), file);
  const task = owner.toUpperCase() + "-WF" + number;
  assert.ok(labels.includes(task), "Missing diagram entry for " + task);
  const ref = "[" + task + "](workflows/" + file + ") | `" + ids[file] + "`";
  assert.equal(evidence.split(ref).length, 2, "Missing or ambiguous execution evidence / deployment ID for " + task);
  const raw = read("workflows/" + file);
  const { id, nodes, connections } = JSON.parse(raw);
  if (id !== undefined) assert.equal(id, ids[file], "Embedded ID differs from deployment ID in " + file);
  const names = new Set(nodes.map(node => node.name));
  assert.equal(names.size, nodes.length, "Duplicate node name in " + file);
  assert.equal(new Set(nodes.map(node => node.id)).size, nodes.length, "Duplicate node ID in " + file);
  for (const [from, outputs] of Object.entries(connections)) {
    assert.ok(names.has(from), "Unknown edge source in " + file);
    assert.deepEqual(Object.keys(outputs), ["main"], "Unexpected connection type in " + file);
    for (const edge of outputs.main.flat()) {
      assert.ok(names.has(edge.node), "Unknown edge target in " + file);
      assert.equal(edge.type, "main", file);
      assert.ok(Number.isInteger(edge.index) && edge.index >= 0, file);
    }
  }
  const stack = [];
  for (const node of nodes) {
    assert.ok(node.name && node.id, "Missing node name or ID in " + file);
    if (node.disabled) continue;
    if (node.type.endsWith(".scheduleTrigger")) schedules++;
    if (/\.(manualTrigger|scheduleTrigger)$/.test(node.type)) stack.push(node.name);
    if (node.type.endsWith(".webhook")) {
      const { path, httpMethod, authentication } = node.parameters;
      assert.equal(authentication, "headerAuth", file);
      assert.equal(node.credentials?.httpHeaderAuth?.id, "comm-pr-callback", file);
      assert.ok(path && httpMethod, file);
      const route = httpMethod + " " + path;
      assert.ok(!routes.has(route), "Duplicate webhook in " + file);
      routes.add(route);
      stack.push(node.name);
    }
  }
  const reached = new Set();
  while (stack.length) {
    const name = stack.pop();
    assert.ok(names.has(name), "Missing node in " + file);
    if (reached.has(name)) continue;
    reached.add(name);
    for (const next of connections[name]?.main?.flat() ?? []) stack.push(next.node);
  }
  assert.equal(reached.size, nodes.length, "Unreachable nodes in " + file);
  return { task, file, deploymentId: ids[file], nodes: nodes.length,
    sha256: createHash("sha256").update(raw).digest("hex") };
});
assert.equal(pending.size, 0, "Missing workflows: " + [...pending].join(", "));
assert.equal(routes.size, 22, "Unexpected number of authenticated webhooks");
assert.equal(schedules, 16, "Unexpected number of schedule triggers");
const nodeCount = inventory.reduce((sum, item) => sum + item.nodes, 0);
console.log(JSON.stringify({ workflowCount: inventory.length, webhookCount: routes.size,
  scheduleCount: schedules, nodeCount, inventory }, null, 2));
