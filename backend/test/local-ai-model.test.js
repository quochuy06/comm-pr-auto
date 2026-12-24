import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("Ollama pins the selected generation model and preserves the BGE index revision", () => {
  const url = new URL("../src/services/localAI.js", import.meta.url);
  const probe = value => {
    const env = { ...process.env };
    if (value === undefined) delete env.HYBRID_AI_QWEN;
    else env.HYBRID_AI_QWEN = value;
    return spawnSync(process.execPath, ["--input-type=module", "-e",
      `import { QWEN, EMBEDDING_REVISION } from ${JSON.stringify(url.href)};
       console.log(QWEN, EMBEDDING_REVISION);`], { env, encoding: "utf8" });
  };
  for (const model of [undefined, "qwen3:4b-instruct", "qwen3:0.6b"]) {
    const run = probe(model);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), (model ?? "qwen3:4b-instruct") + " 790764642607-nfc-v1");
  }
  for (const invalid of ["", "qwen3:latest", "qwen3:0.6b ", "other"]) {
    const run = probe(invalid);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Invalid HYBRID_AI_QWEN/);
  }
});
