import { writeWorkflow } from "../workflow-builder.mjs";
import { validateVideoSnapshot, generationMetrics, publicationMetrics, videoReport } from "../../../backend/src/services/videoReportMetrics.js";

export function buildVideoEffectiveness() {
  const credentials = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const code = (name, fn, body) => ({ name, type: "n8n-nodes-base.code", typeVersion: 2,
    parameters: { jsCode: fn.toString() + "\n" + body } });
  const nodes = [
    { name: "01 Receive authenticated video report", type: "n8n-nodes-base.webhook", typeVersion: 2,
      webhookId: "comm-pr-video-effectiveness-report", credentials,
      parameters: { httpMethod: "POST", path: "video-effectiveness-report", authentication: "headerAuth",
        responseMode: "lastNode", options: {} } },
    code("02 Validate period and anonymous rows", validateVideoSnapshot, `
const { jobId, entityId, context } = $input.first().json.body ?? {};
if (![jobId, entityId].every(id => typeof id === "string" && id.length > 0 && id.length <= 128))
  throw new Error("Invalid report identifiers");
validateVideoSnapshot(context);
return [{ json: { jobId, entityId, context } }];`),
    code("03 Count jobs, failures, latency and documented charges", generationMetrics, `
const { jobId, entityId, context } = $input.first().json;
const { jobs, schedules, pageId, capturedAt, period } = context;
return [{ json: { jobId, entityId, meta: { pageId, capturedAt, period }, schedules, generation: generationMetrics(jobs) } }];`),
    code("04 Aggregate verified Reels and metric coverage", publicationMetrics, `
const { schedules, ...report } = $input.first().json;
return [{ json: { ...report, publication: publicationMetrics(schedules) } }];`),
    code("05 Attach sources and measurement definitions", videoReport, `
const { jobId, entityId, meta, generation, publication } = $input.first().json;
return [{ json: { jobId, entityId, result: videoReport(meta, generation, publication) } }];`),
    { name: "06 Save verified report", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, credentials,
      parameters: { method: "POST", url: "http://172.17.0.1:5000/api/workflow-internal/video-effectiveness-reports/callback",
        authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", sendBody: true,
        specifyBody: "json", jsonBody: "={{ JSON.stringify($json) }}", options: { timeout: 30000 } } },
  ];
  const connections = {};
  nodes.forEach((node, i) => {
    node.id = "video-report-" + (i + 1);
    node.position = [i * 260, 0];
    if (i) connections[nodes[i - 1].name] = { main: [[{ node: node.name, type: "main", index: 0 }]] };
  });
  writeWorkflow("bao-06-video-effectiveness.json", {
    name: "Bảo · 06 · Hiệu quả video", nodes, connections, active: false,
    settings: { executionOrder: "v1", executionTimeout: 120, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false },
  });
}
