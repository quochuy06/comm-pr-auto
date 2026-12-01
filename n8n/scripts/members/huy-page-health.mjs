import { classifyPageHealth } from "../../../backend/src/services/pageHealthStatus.js";
import { writeWorkflow } from "../workflow-builder.mjs";

export function buildPageHealth() {
  const name = {
    schedule: "01 Check every morning",
    webhook: "02 Run authenticated check",
    probe: "03 Read Page capabilities",
    classify: "04 Classify Page connection",
    persist: "05 Record status and deduplicate alerts",
  };
  const token = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const base = "http://172.17.0.1:5000/api/workflow-internal/page-health";
  const request = (method, path) => ({
    method, url: `${base}/${path}`,
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    options: { timeout: 30000 },
    ...(method === "POST" ? { sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json) }}" } : {}),
  });
  const nodes = [
    { name: name.schedule, type: "scheduleTrigger", typeVersion: 1.2,
      parameters: { rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 7, triggerAtMinute: 0 }] } } },
    { name: name.webhook, type: "webhook", typeVersion: 2, webhookId: "comm-pr-page-health",
      credentials: token, parameters: { httpMethod: "POST", path: "check-page-connection", authentication: "headerAuth",
        responseMode: "onReceived", options: {} } },
    { name: name.probe, type: "httpRequest", typeVersion: 4.2, credentials: token, parameters: request("GET", "probe") },
    { name: name.classify, type: "code", typeVersion: 2, parameters: { jsCode: `
${classifyPageHealth.toString()}
const snapshot = $input.first().json;
return { json: { ...snapshot, status: classifyPageHealth(snapshot.checks) } };` } },
    { name: name.persist, type: "httpRequest", typeVersion: 4.2, credentials: token, parameters: request("POST", "result") },
  ].map((node, index) => ({
    ...node, id: `page-health-${index + 1}`, type: `n8n-nodes-base.${node.type}`,
    position: index < 2 ? [0, index * 160] : [(index - 1) * 260, 80],
  }));
  const connections = Object.fromEntries([
    [name.schedule, name.probe], [name.webhook, name.probe],
    [name.probe, name.classify], [name.classify, name.persist],
  ].map(([source, node]) => [source, { main: [[{ node, type: "main", index: 0 }]] }]));
  writeWorkflow("huy-05-page-health.json", {
    name: "Huy · 05 · Kiểm tra kết nối Facebook Page", nodes, connections, active: false,
    settings: { executionOrder: "v1", executionTimeout: 90, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false },
  });
}
