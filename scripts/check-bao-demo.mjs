// BAO-QA01. Check the handoff against the checkout without running any workflows.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import test from "node:test";

const docs = fileURLToPath(new URL("../frontend/docs/", import.meta.url));
const guide = readFileSync(join(docs, "BAO-QA01.md"), "utf8");
const evidence = readFileSync(join(docs, "BAO-AI06.md"), "utf8");
const links = text => [...text.matchAll(/\]\(([^)]+)\)/g)].map(match => match[1]);
const routes = text => [...text.matchAll(/`(\/[a-z/-]+(?:#[a-z]+)?)`/g)].map(match => match[1]);
const workflows = text => links(text).filter(link => link.startsWith("../../n8n/workflows/"));

test("six scenes each identify a screen and the corresponding workflow", () => {
  const scenes = guide.split(/^## \d+\. /m).slice(1);
  assert.equal(scenes.length, 6);
  const required = [
    ["/knowledge/documents", "hoang-03"],
    ["/settings/automation", "phuc-05"],
    ["/settings/automation", "phuc-04"],
    ["/replies", "hoang-05"],
    ["/studio/pr", "huy-04"],
    ["/studio/video", "hoang-07"],
  ];
  for (const [index, [route, workflow]] of required.entries()) {
    const scene = scenes[index].split(/^### /m)[0];
    assert.ok(routes(scene).includes(route), route);
    assert.ok(workflows(scene).some(name => name.includes("/" + workflow + "-")), workflow);
  }
});

test("all handoff links resolve, screenshots match the stated viewports", () => {
  const screenshots = new Set();
  for (const link of links(guide + "\n" + evidence)) {
    const path = resolve(docs, link);
    assert.ok(statSync(path).isFile(), link);
    if (!link.endsWith(".png")) continue;
    const bytes = readFileSync(path);
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(bytes.subarray(-8, -4).toString(), "IEND");
    const width = Number(link.match(/-(390|1440)-/)[1]);
    assert.equal(bytes.readUInt32BE(16), width);
    assert.ok(bytes.readUInt32BE(20) >= (width === 390 ? 844 : 1024));
    screenshots.add(link);
  }
  assert.equal(screenshots.size, 7);
});

test("linked n8n workflows have reachable HTTP steps from their triggers", t => {
  const files = new Set(workflows(guide));
  for (const file of files) {
    const { nodes, connections } = JSON.parse(readFileSync(resolve(docs, file), "utf8"));
    const names = new Set(nodes.map(node => node.name));
    const reached = new Set(nodes.filter(node =>
      /\.(webhook|scheduleTrigger|manualTrigger)$/.test(node.type) && !node.disabled
    ).map(node => node.name));
    for (const name of reached) {
      for (const edge of (connections[name]?.main ?? []).flat()) {
        assert.ok(names.has(edge.node), file + " → " + edge.node);
        reached.add(edge.node);
      }
    }
    const requests = nodes.filter(node => node.type.endsWith(".httpRequest") && !node.disabled);
    assert.ok(requests.length > 0, file);
    for (const node of requests) assert.ok(reached.has(node.name), file + " → " + node.name);
  }
  t.diagnostic(files.size + " workflow graphs checked offline");
});

test("documented Next.js routes and fragment IDs exist", async t => {
  const paths = new Set();
  for (const route of new Set(routes(guide))) {
    const [path, fragment] = route.split("#");
    const folder = join(docs, "../src/app", path);
    assert.ok(statSync(join(folder, "page.tsx")).isFile(), route);
    if (fragment) {
      const files = readdirSync(folder).filter(name => name.endsWith(".tsx"));
      assert.ok(files.some(name => readFileSync(join(folder, name), "utf8").includes('id="' + fragment + '"')), route);
    }
    paths.add(path);
  }
  if (process.env.BAO_CHECK_LOCAL_UI === "yes") {
    for (const path of paths) {
      const response = await fetch("http://127.0.0.1:29624" + path, {
        signal: AbortSignal.timeout(5000), redirect: "error",
      });
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("content-type"), /text\/html/);
      assert.match(await response.text(), /<html[ >]/);
    }
    t.diagnostic(paths.size + " local HTML pages returned HTTP 200");
  }
});
