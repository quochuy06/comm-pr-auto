// Bind both inference and receipt checks to the configured model. Never
// substitute a model reported by the bridge for the one selected here.
export const QWEN = process.env.HYBRID_AI_QWEN ?? "qwen3:4b-instruct";
if (!["qwen3:4b-instruct", "qwen3:0.6b"].includes(QWEN)) throw new Error("Invalid HYBRID_AI_QWEN");
export const BGE = "bge-m3";
export const BGE_DIGEST = "7907646426070047a77226ac3e684fbbe8410524f7b4a74d02837e43f2146bab";
export const EMBEDDING_REVISION = BGE_DIGEST.slice(0, 12) + "-nfc-v1";

export function aiError(code) {
  return Object.assign(new Error(code), { code, needsHuman: true });
}

export function bridgeToken() {
  const token = process.env.HYBRID_AI_TOKEN;
  if (!/^[a-f0-9]{64}$/i.test(token)) throw aiError("LOCAL_NOT_CONFIGURED");
  return token;
}

export function port(value = "21435") {
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw aiError("LOCAL_NOT_CONFIGURED");
  return Number(value);
}

export function validInputs(texts) {
  return Array.isArray(texts) && texts.length > 0 && texts.length <= 8 &&
    texts.every(s => typeof s === "string" && s.trim() && s.length <= 12000);
}

export function validGeneration({ prompt, schema } = {}) {
  return typeof prompt === "string" && prompt.trim() && prompt.length <= 12000 &&
    schema?.type === "object" && typeof schema.properties === "object" && schema.properties !== null;
}
