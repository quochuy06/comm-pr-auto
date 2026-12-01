import { writeWorkflow } from "../workflow-builder.mjs";

export function buildPrDelivery() {
  const base = "http://172.17.0.1:5000/api/workflow-internal/pr-delivery";
  const token = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const nodes = [
    { name: "01 Check queue every minute", type: "scheduleTrigger", typeVersion: 1.2,
      parameters: { rule: { interval: [{ field: "minutes", minutesInterval: 1 }] } } },
    { name: "02 Run authenticated check", type: "webhook", typeVersion: 2, webhookId: "comm-pr-comment-delivery",
      credentials: token, parameters: { httpMethod: "POST", path: "deliver-pr-comments", authentication: "headerAuth",
        responseMode: "onReceived", options: {} } },
    { name: "03 Read pending PR jobs", type: "httpRequest", typeVersion: 4.2, credentials: token,
      parameters: { method: "GET", url: `${base}/candidates`, authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth", options: { timeout: 15000 } } },
    { name: "04 Select job IDs", type: "code", typeVersion: 2, parameters: { jsCode: `
const { candidates } = $input.first().json;
if (!Array.isArray(candidates) || candidates.length > 10) throw new Error("Invalid PR candidate batch");
return candidates.map(({ id }) => {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error("Invalid PR candidate ID");
  return { json: { id } };
});` } },
    { name: "05 Claim and send reviewed comment", type: "httpRequest", typeVersion: 4.2, credentials: token,
      parameters: { method: "POST", url: `${base}/send`, sendBody: true, specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ id: $json.id }) }}", authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth", options: { timeout: 40000 } } },
    { name: "06 Summarize delivery outcomes", type: "code", typeVersion: 2, parameters: { jsCode: `
const counts = { SENT: 0, FAILED: 0, UNCERTAIN: 0, IGNORED: 0 };
for (const { json } of $input.all()) {
  if (!Object.hasOwn(counts, json.status)) throw new Error("Unexpected PR delivery result");
  counts[json.status]++;
}
return { json: counts };` } },
  ].map((node, index) => ({
    ...node, id: `pr-delivery-${index + 1}`, type: `n8n-nodes-base.${node.type}`,
    position: index < 2 ? [0, index * 160] : [(index - 1) * 260, 80],
  }));
  const connections = Object.fromEntries([[0, 2], [1, 2], [2, 3], [3, 4], [4, 5]].map(([from, to]) =>
    [nodes[from].name, { main: [[{ node: nodes[to].name, type: "main", index: 0 }]] }]));
  writeWorkflow("huy-04-pr-delivery.json", {
    name: "Huy · 04 · Gửi comment PR sau xuất bản", nodes, connections, active: false,
    settings: { executionOrder: "v1", executionTimeout: 300, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false },
  });
}
