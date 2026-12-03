import { writeWorkflow } from "../workflow-builder.mjs";
import { summarizeKnowledgeGaps } from "../../../backend/src/services/knowledgeGapMetrics.js";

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
  const reconciliation = [
    node("reconcile-tick", "01 Every five minutes", "scheduleTrigger", { rule: { interval: [{ field: "minutes", minutesInterval: 5 }] } }),
    webhook("reconcile-manual", "02 Reconcile on demand", "reconcile-uncertain-sends"),
    request("reconcile-list", "03 Select uncertain deliveries", "/reconciliation/candidates"),
    code("reconcile-select", "04 Validate delivery references", candidates(25, ["type", "id"])),
    request("reconcile-evidence", "05 Read remote evidence", "/reconciliation/evidence", "POST"),
    node("reconcile-match", "06 Has unique verified match", "if", {
      conditions: { options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
        conditions: [{ id: "unique-match", leftValue: "={{ $json.status }}", rightValue: "MATCHED", operator: { type: "string", operation: "equals" } }], combinator: "and" },
      options: {},
    }),
    request("reconcile-confirm", "07 Recheck evidence and confirm", "/reconciliation/confirm", "POST"),
    code("reconcile-human", "08 Keep unresolved for human review", `return $input.all().map(({ json }) => ({ json: { id: json.id, type: json.type, status: json.status, requiresHuman: json.status !== "IGNORED" } }));`),
  ];
  save("huy-06-reconciliation.json", "Huy · 06 · Đối soát lượt gửi chưa rõ", reconciliation,
    [[0,2],[1,2],[2,3],[3,4],[4,5],[5,6,0],[5,7,1]]);
  const gaps = [
    webhook("gap-job", "01 Receive report snapshot", "knowledge-gap-report"),
    code("gap-validate", "02 Validate aggregate snapshot", `
const { jobId, entityId, context } = $input.first().json.body ?? {};
const reasons = ["KEYWORD_CONFLICT", "KNOWLEDGE_CONFLICT", "MISSING_APPROVED_SOURCES", "AI_NOT_PASSED", "SENT", "UNCERTAIN", "FAILED", "SKIPPED", "REJECTED", "NEEDS_HUMAN", "PENDING_APPROVAL", "PROCESSING"];
if (![jobId, entityId, context?.pageId].every(value => typeof value === "string" && value.length > 0 && value.length <= 128) ||
  !["ALL", "COMMENT", "MESSENGER"].includes(context.channel) || !Array.isArray(context.rows) || context.rows.length > 500 ||
  ![context.period?.from, context.period?.to, context.capturedAt].every(value => typeof value === "string" && Number.isFinite(Date.parse(value)))) throw new Error("Invalid report snapshot");
const groups = new Set();
for (const row of context.rows) {
  const key = JSON.stringify([row.channel, row.ruleId, row.reason]);
  if (!["COMMENT", "MESSENGER"].includes(row.channel) || (context.channel !== "ALL" && row.channel !== context.channel) ||
    !(row.ruleId === null || (typeof row.ruleId === "string" && row.ruleId.length <= 128)) || !reasons.includes(row.reason) ||
    !Number.isSafeInteger(row.count) || row.count < 1 || groups.has(key)) throw new Error("Invalid report group");
  groups.add(key);
}
return [{ json: { jobId, entityId, context } }];`),
    code("gap-aggregate", "03 Group rule outcomes and propose draft FAQs", `
${summarizeKnowledgeGaps.toString()}
const { jobId, entityId, context } = $input.first().json;
return [{ json: { jobId, entityId, result: summarizeKnowledgeGaps(context) } }];`),
    request("gap-save", "04 Save report and draft suggestions", "/knowledge-gap-reports/callback", "POST"),
  ];
  gaps[0].parameters.responseMode = "lastNode";
  save("bao-05-knowledge-gaps.json", "Bảo · 05 · Hiệu quả luật và khoảng trống tri thức", gaps, [[0,1],[1,2],[2,3]]);
}
