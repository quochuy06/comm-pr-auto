import { writeWorkflow } from "../workflow-builder.mjs";

export function buildG3Workflows() {
  const token = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const base = "http://172.17.0.1:5000/api/workflow-internal";
  const node = (id, name, type, parameters, extra = {}) => ({ id, name,
    type: `n8n-nodes-base.${type}`, typeVersion: { httpRequest: 4.2, webhook: 2, code: 2, if: 2.2, scheduleTrigger: 1.2 }[type],
    position: [0, 0], parameters, ...extra });
  const request = (id, name, path, method = "GET") => node(id, name, "httpRequest", {
    method, url: base + path, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    ...(method === "POST" ? { sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json) }}" } : {}),
    options: { timeout: 60000 },
  }, { credentials: token });
  const webhook = (id, name, path) => node(id, name, "webhook", {
    httpMethod: "POST", path, authentication: "headerAuth", responseMode: "onReceived", options: {},
  }, { credentials: token, webhookId: `comm-pr-${path}` });
  const code = (id, name, jsCode) => node(id, name, "code", { jsCode });
  const save = (file, name, nodes, edges) => {
    const connections = {};
    for (const [from, to, output = 0] of edges) {
      connections[nodes[from].name] ??= { main: [] };
      while (connections[nodes[from].name].main.length <= output) connections[nodes[from].name].main.push([]);
      connections[nodes[from].name].main[output].push({ node: nodes[to].name, type: "main", index: 0 });
    }
    nodes.forEach((entry, index) => { entry.position = [index < 2 ? 0 : (index - 1) * 240, index === 1 ? 180 : 0]; });
    writeWorkflow(file, { name, nodes, connections, active: false, settings: {
      executionOrder: "v1", executionTimeout: 600, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false,
    } });
  };
  const candidates = (max, fields) => `
const { candidates } = $input.first().json;
if (!Array.isArray(candidates) || candidates.length > ${max}) throw new Error("Invalid candidate batch");
return candidates.map(row => {
  if (!row || typeof row.id !== "string" || !/^[a-f0-9-]{36}$/i.test(row.id)) throw new Error("Invalid candidate ID");
  ${fields.includes("type") ? 'if (!["POST", "PR", "REPLY", "ADVICE", "GREETING"].includes(row.type)) throw new Error("Invalid send type");' : ''}
  return { json: { ${fields.map(field => `${field}: row.${field}`).join(', ')} } };
});`;
  const metrics = [
    node("metrics-tick", "01 Every fifteen minutes", "scheduleTrigger", { rule: { interval: [{ field: "minutes", minutesInterval: 15 }] } }),
    webhook("metrics-manual", "02 Sync on demand", "sync-facebook-metrics"),
    request("metrics-list", "03 Select published posts missing fresh metrics", "/metric-sync/candidates"),
    code("metrics-select", "04 Validate publication IDs", candidates(10, ["id"])),
    request("metrics-fetch", "05 Read and save adapter metrics", "/metric-sync/collect", "POST"),
    code("metrics-result", "06 Classify sync outcomes", `
const allowed = ["SYNCED", "PARTIAL", "FRESH", "IGNORED", "ACCESS_ERROR", "QUOTA", "SERVICE_ERROR"];
const counts = Object.fromEntries(allowed.map(key => [key, 0]));
for (const { json } of $input.all()) {
  if (!allowed.includes(json.status)) throw new Error("Invalid metrics outcome");
  counts[json.status]++;
}
return [{ json: { source: "FACEBOOK", counts, requiresAttention: counts.ACCESS_ERROR + counts.QUOTA + counts.SERVICE_ERROR > 0 } }];`),
  ];
  save("bao-03-facebook-metrics.json", "Bảo · 03 · Đồng bộ số liệu Facebook", metrics, [[0,2],[1,2],[2,3],[3,4],[4,5]]);
}
