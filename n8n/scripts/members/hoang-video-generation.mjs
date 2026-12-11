import { writeWorkflow } from "../workflow-builder.mjs";

export function buildVideoGeneration() {
  const credentials = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const base = "http://172.17.0.1:5000/api/workflow-internal/video-generation";
  const request = (name, path, method, timeout) => ({
    name, type: "httpRequest", version: 4.2, credentials,
    parameters: {
      method, url: `${base}/${path}`,
      authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
      ...(method === "POST" ? { sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify({ jobId: $json.jobId }) }}" } : {}),
      options: { timeout },
    },
  });
  const branch = (name, expression) => ({
    name, type: "if", version: 2.2,
    parameters: { conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{ id: name, leftValue: expression, operator: { type: "boolean", operation: "true", singleValue: true } }],
      combinator: "and",
    }, options: {} },
  });
  const code = (name, jsCode) => ({ name, type: "code", version: 2, parameters: { jsCode } });

  const nodes = [
    { name: "01 Check the queue every fifteen seconds", type: "scheduleTrigger", version: 1.2,
      parameters: { rule: { interval: [{ field: "seconds", secondsInterval: 15 }] } } },
    { name: "02 Run an authenticated queue check", type: "webhook", version: 2, credentials,
      webhookId: "comm-pr-video-generation",
      parameters: { httpMethod: "POST", path: "generate-due-videos", authentication: "headerAuth", responseMode: "onReceived", options: {} } },
    request("03 Read due Studio jobs", "candidates", "GET", 15_000),
    code("04 Validate jobs and requested actions", `
const { candidates } = $input.first().json;
if (!Array.isArray(candidates) || candidates.length > 5) throw new Error("Invalid video generation batch");
return candidates.map(({ jobId, action }) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId) ||
      !["SUBMIT", "POLL"].includes(action)) throw new Error("Invalid video generation reference");
  return { json: { jobId, action } };
});`),
    branch("05 Is this a new submission", '={{ $json.action === "SUBMIT" }}'),
    request("06 Claim and submit to the saved provider", "submit", "POST", 45_000),
    branch("07 Provider work is pending", '={{ $json.status === "PENDING" }}'),
    { name: "08 Wait before the first poll", type: "wait", version: 1.1,
      parameters: { resume: "timeInterval", amount: 5, unit: "seconds" } },
    request("09 Poll, verify MP4 and save terminal state", "poll", "POST", 210_000),
    branch("10 A verified asset is ready", '={{ $json.status === "SUCCEEDED" && $json.verified === true }}'),
    code("11 Report a verified asset", 'return $input.all().map(({ json: { jobId } }) => ({ json: { jobId, outcome: "ASSET_READY" } }));'),
    code("12 Report failure or continued waiting", `
return $input.all().map(({ json: { jobId, status } }) => {
  if (!["PENDING", "FAILED"].includes(status)) throw new Error("Unexpected video result without verification");
  return { json: { jobId, outcome: status === "PENDING" ? "POLL_LATER" : "FAILED" } };
});`),
  ].map(({ type, version, ...node }, i) => ({
    ...node, type: `n8n-nodes-base.${type}`, typeVersion: version,
    id: `video-generation-${i + 1}`, position: [(i < 2 ? 0 : (i - 1) * 245), [1, 11].includes(i) ? 190 : 0],
  }));

  const connections = {};
  for (const [from, to, output = 0] of [
    [0, 2], [1, 2], [2, 3], [3, 4], [4, 5], [4, 8, 1], [5, 6], [6, 7], [6, 9, 1],
    [7, 8], [8, 9], [9, 10], [9, 11, 1],
  ]) {
    const edges = (connections[nodes[from].name] ??= { main: [] }).main;
    while (edges.length <= output) edges.push([]);
    edges[output].push({ node: nodes[to].name, type: "main", index: 0 });
  }
  writeWorkflow("hoang-07-video-generation.json", {
    name: "Hoàng · 07 · Sinh video AI từ Video Studio",
    nodes, connections, active: false,
    settings: {
      executionOrder: "v1", executionTimeout: 600, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false,
    },
  });
}
