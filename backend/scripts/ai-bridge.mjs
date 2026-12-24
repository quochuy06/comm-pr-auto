// Only expose the operations used by the backend. Never proxy arbitrary Ollama URLs.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { equalSecret } from "../src/lib/security.js";
import { BGE, BGE_DIGEST, QWEN, bridgeToken, port, validInputs, validGeneration, aiError } from "../src/services/localAI.js";

export function createBridge({ ollamaPort = port(process.env.HYBRID_OLLAMA_PORT ?? "11434"), token = bridgeToken() } = {}) {
  let busy = false;
  return createServer(async (req, res) => {
    function send(status, data) {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    }
    if (!equalSecret(req.headers.authorization, "Bearer " + token)) return send(401, { code: "LOCAL_UNAUTHORIZED" });
    const status = req.url === "/status" && req.method === "GET";
    if (!status && !(req.method === "POST" && ["/embed", "/generate"].includes(req.url)))
      return send(404, { code: "LOCAL_INVALID_REQUEST" });

    // Abort inference when the caller disconnects, including an expired deadline.
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    async function call(path, body) {
      const response = await fetch("http://127.0.0.1:" + ollamaPort + "/api/" + path, {
        method: body ? "POST" : "GET", signal, redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw aiError(response.status === 404 ? "LOCAL_MODEL_MISSING" : "LOCAL_INFERENCE_ERROR");
      }
      return response.json();
    }

    let acquired = false;
    try {
      let input;
      if (!status) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 400000) return send(413, { code: "LOCAL_INVALID_REQUEST" });
          chunks.push(chunk);
        }
        try { input = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { return send(400, { code: "LOCAL_INVALID_REQUEST" }); }
        if (!input || !(req.url === "/embed" ? validInputs(input.texts) : validGeneration(input)))
          return send(400, { code: "LOCAL_INVALID_REQUEST" });
        if (busy) return send(429, { code: "LOCAL_BUSY" });
        busy = acquired = true;
      }
      const { models } = await call("tags");
      if (!Array.isArray(models)) throw aiError("LOCAL_INVALID_RESPONSE");
      const inventory = [
        { name: QWEN, ready: models.some(m => m.name === QWEN) },
        { name: BGE, ready: models.some(m => [BGE, BGE + ":latest"].includes(m.name) && m.digest === BGE_DIGEST) },
      ];
      if (status) return send(200, { models: inventory });
      const embed = req.url === "/embed";
      const model = embed ? BGE : QWEN;
      if (!inventory.find(m => m.name === model).ready) throw aiError("LOCAL_MODEL_MISSING");
      const data = embed
        ? await call("embed", { model, input: input.texts, truncate: false })
        : await call("generate", { model, prompt: input.prompt, format: input.schema, stream: false,
            ...(QWEN === "qwen3:0.6b" ? { think: false } : {}),
            options: { temperature: 0, num_ctx: 4096, num_predict: 512 } });
      if (data.model !== model || (!embed && (data.done !== true || data.done_reason !== "stop")))
        throw aiError("LOCAL_INVALID_RESPONSE");
      send(200, embed ? { model, embeddings: data.embeddings } : { model, response: data.response });
    } catch (error) {
      const code = signal.aborted ? "LOCAL_TIMEOUT" : error instanceof SyntaxError ? "LOCAL_INVALID_RESPONSE" :
        error.needsHuman ? error.code : "LOCAL_UNAVAILABLE";
      if (!res.destroyed) send(502, { code });
    } finally {
      if (acquired) busy = false;
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createBridge().listen(port(process.env.HYBRID_AI_PORT), "127.0.0.1",
    () => console.log("AI bridge ready on loopback"));
}
