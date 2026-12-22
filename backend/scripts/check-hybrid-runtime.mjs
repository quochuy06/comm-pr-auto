// Run from the backend directory. The same file can be piped to a container
// with node --input-type=module, without installing scripts in its image.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const { modelStatus } = await import(pathToFileURL(resolve("src/services/hybridAI.js")));
const trace = async stage => {
  const state = await modelStatus();
  console.log(JSON.stringify({ stage, ...state }));
  return state;
};
const ready = s => s.provider === "ollama" && !s.allowCloud && !s.errorCode &&
  s.models.length === 2 && s.models.every(m => m.ready);
if (!ready(await trace("initial"))) {
  process.exitCode = 1;
} else if (process.env.DEMO_OFFLINE === "true") {
  // Only this child process changes its socket. No real connection is stopped.
  const saved = process.env.HYBRID_AI_SOCKET;
  let down;
  try {
    process.env.HYBRID_AI_SOCKET = "/tmp/no-bridge-" + randomUUID() + ".sock";
    down = await trace("isolated-offline");
  } finally {
    if (saved === undefined) delete process.env.HYBRID_AI_SOCKET;
    else process.env.HYBRID_AI_SOCKET = saved;
  }
  const after = await trace("restored");
  if (down.errorCode !== "LOCAL_UNAVAILABLE" || down.models.some(m => m.ready) ||
      down.allowCloud || !ready(after)) process.exitCode = 1;
}
