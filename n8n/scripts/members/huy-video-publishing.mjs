import { writeWorkflow } from "../workflow-builder.mjs";

export function buildVideoPublishing() {
  const base = "http://172.17.0.1:5000/api/workflow-internal/video-publishing";
  const credentials = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const request = (name, path, method = "POST", timeout = 30_000) => ({
    name, type: "httpRequest", version: 4.2, credentials,
    parameters: {
      method, url: `${base}/${path}`, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
      ...(method === "POST" ? { sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify({ id: $json.id }) }}" } : {}),
      options: { timeout },
    },
  });
  const branch = (name, expression) => ({
    name, type: "if", version: 2.2,
    parameters: { conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{ id: name, leftValue: expression, rightValue: true, operator: { type: "boolean", operation: "true", singleValue: true } }],
      combinator: "and",
    }, options: {} },
  });
  const nodes = [
    { name: "01 Check video schedules every fifteen seconds", type: "scheduleTrigger", version: 1.2,
      parameters: { rule: { interval: [{ field: "seconds", secondsInterval: 15 }] } } },
    { name: "02 Run authenticated video check", type: "webhook", version: 2, credentials, webhookId: "comm-pr-video-publishing",
      parameters: { httpMethod: "POST", path: "publish-due-videos", authentication: "headerAuth", responseMode: "onReceived", options: {} } },
    request("03 List uploads, due schedules and pending evidence", "candidates", "GET"),
    { name: "04 Validate schedule references and actions", type: "code", version: 2, parameters: { jsCode: `
const { candidates } = $input.first().json;
if (!Array.isArray(candidates) || candidates.length > 5) throw new Error("Invalid video schedule batch");
return candidates.map(({ id, action }) => {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id) || !["UPLOAD", "PUBLISH", "VERIFY"].includes(action))
    throw new Error("Invalid video schedule reference");
  return { json: { id, action } };
});` } },
    branch("05 Needs private upload", '={{ $json.action === "UPLOAD" }}'),
    request("06 Validate approved MP4 and stage it on Meta", "upload", "POST", 100_000),
    branch("07 Uploaded successfully", '={{ $json.status === "UPLOADED" }}'),
    branch("08 Needs publication", '={{ $json.action === "PUBLISH" }}'),
    request("09 Submit publication only when due", "publish"),
    branch("10 Meta outcome needs verification", '={{ ["PUBLISHING", "UNCERTAIN"].includes($json.status) }}'),
    { name: "11 Wait for Meta processing", type: "wait", version: 1.1,
      parameters: { resume: "timeInterval", amount: 5, unit: "seconds" } },
    request("12 Read publication evidence and save state", "verify", "POST", 45_000),
  ].map(({ type, version, ...node }, i) => ({
    ...node, type: `n8n-nodes-base.${type}`, typeVersion: version,
    id: `video-publishing-${i + 1}`, position: [(i < 2 ? 0 : (i - 1) * 235), i === 1 || i === 7 ? 180 : 0],
  }));
  const connections = {};
  for (const [from, to, output = 0] of [[0,2],[1,2],[2,3],[3,4],[4,5],[4,7,1],[5,6],[6,8],[7,8],[7,11,1],[8,9],[9,10],[10,11]]) {
    const edges = (connections[nodes[from].name] ??= { main: [] }).main;
    while (edges.length <= output) edges.push([]);
    edges[output].push({ node: nodes[to].name, type: "main", index: 0 });
  }
  writeWorkflow("huy-03-video-publishing.json", {
    name: "Huy · 03 · Đăng video theo lịch",
    nodes, connections, active: false,
    settings: { executionOrder: "v1", executionTimeout: 360, timezone: "Asia/Ho_Chi_Minh",
      saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false },
  });
}
