import { writeWorkflow } from "../workflow-builder.mjs";

export function buildBackup() {
  const credential = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
  const base = "http://host.docker.internal:8766/backup";
  const versions = { scheduleTrigger: 1.2, manualTrigger: 1, code: 2, if: 2.2, wait: 1.1, httpRequest: 4.2, stopAndError: 1 };
  const nodes = [];
  const add = (id, name, kind, parameters = {}, extra = {}) => {
    const node = { id: `backup-${id}`, name, type: `n8n-nodes-base.${kind}`, typeVersion: versions[kind],
      position: [nodes.length * 230, 0], parameters, ...extra };
    nodes.push(node);
    return name;
  };
  const request = (id, name, method, url) => add(id, name, "httpRequest", {
    method, url, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    options: { timeout: 15000, redirect: { redirect: { followRedirects: false } } },
  }, { credentials: credential, onError: "continueRegularOutput" });
  const condition = (id, name, expression) => add(id, name, "if", {
    conditions: { options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{ id, leftValue: expression, rightValue: true,
        operator: { type: "boolean", operation: "true", singleValue: true } }], combinator: "and" },
    options: {},
  });

  const schedule = add("schedule", "01 Daily backup at 02:30", "scheduleTrigger", {
    rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 2, triggerAtMinute: 30 }] },
  });
  const manual = add("manual", "02 Run backup on demand", "manualTrigger", {}, { position: [0, 210] });
  const prepare = add("deadline", "03 Set polling deadline", "code", { jsCode: `
return [{ json: { deadline: Date.now() + 4 * 60 * 60 * 1000 } }];` });
  const start = request("start", "04 Request today's backup", "POST", base);
  const classify = add("classify", "05 Validate runner receipt", "code", { jsCode: `
const receipt = $input.first().json;
const initial = $("04 Request today's backup").first().json;
const deadline = $('03 Set polling deadline').first().json.deadline;
const validId = value => typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value);
const failure = code => [{ json: { status: "FAILED", code } }];
if (!validId(initial.runId) || receipt.runId !== initial.runId) return failure("RUNNER_UNAVAILABLE_OR_INVALID");
if (receipt.status === "RUNNING") {
  if (Date.now() >= deadline) return failure("POLL_TIMEOUT");
  return [{ json: { runId: receipt.runId, status: "RUNNING" } }];
}
if (receipt.status === "FAILED") {
  return failure(typeof receipt.code === "string" && /^[A-Z_]{1,40}$/.test(receipt.code) ? receipt.code : "RUNNER_FAILED");
}
if (receipt.status !== "VERIFIED") return failure("UNEXPECTED_STATUS");
return [{ json: receipt }];` });
  const running = condition("running", "06 Is backup still running?", '={{ $json.status === "RUNNING" }}');
  const wait = add("wait", "07 Wait before polling", "wait", { resume: "timeInterval", amount: 90, unit: "seconds" },
    { webhookId: "comm-pr-backup-wait", position: [1380, -200] });
  const poll = request("poll", "08 Read backup progress", "GET", `={{ '${base}/' + $json.runId }}`);
  nodes.at(-1).position = [1610, -200];
  const check = add("manifest", "09 Verify manifest summary", "code", { jsCode: `
const receipt = $input.first().json;
if (receipt.status === "FAILED") return [{ json: receipt }];
const expected = ["postgres.dump", "n8n.tar.gz", "media.tar.gz"];
const start = Date.parse(receipt.startedAt);
const finish = Date.parse(receipt.finishedAt);
const timestamp = value => typeof value === "string" && /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\+00:00$/.test(value);
const dayInVietnam = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
const validTime = timestamp(receipt.startedAt) && timestamp(receipt.finishedAt)
  && Number.isFinite(start) && Number.isFinite(finish) && dayInVietnam.format(start) === receipt.runId
  && finish >= start && finish <= Date.now() + 60000 && Date.now() - finish < 30 * 60 * 60 * 1000;
const validFiles = Array.isArray(receipt.artifacts) && receipt.artifacts.length === expected.length
  && expected.every(name => {
    const file = receipt.artifacts.find(entry => entry?.name === name);
    return Number.isSafeInteger(file?.bytes) && file.bytes > 0
      && typeof file.sha256 === "string" && /^[a-f0-9]{64}$/.test(file.sha256);
  });
if (receipt.version !== 1 || !validTime || !validFiles) {
  return [{ json: { status: "FAILED", code: "INVALID_MANIFEST" } }];
}
return [{ json: { status: "VERIFIED", runId: receipt.runId, startedAt: receipt.startedAt,
  finishedAt: receipt.finishedAt, artifacts: expected.map(name => {
    const { bytes, sha256 } = receipt.artifacts.find(file => file.name === name);
    return { name, bytes, sha256 };
  }) } }];` });
  const verified = condition("verified", "10 Was backup verified?", '={{ $json.status === "VERIFIED" }}');
  const success = add("result", "11 Record verified backup", "code", {
    jsCode: 'return [{ json: { ...$input.first().json, workflow: "HUY-WF07" } }];',
  });
  const alert = add("alert", "12 Raise backup alert", "stopAndError", {
    errorMessage: '={{ "HUY-WF07 backup requires attention (" + $json.code + ")" }}',
  }, { position: [2530, 210] });

  const connections = {};
  for (const [from, to, branch = 0] of [[schedule, prepare], [manual, prepare], [prepare, start],
    [start, classify], [classify, running], [running, wait], [wait, poll], [poll, classify],
    [running, check, 1], [check, verified], [verified, success], [verified, alert, 1]]) {
    connections[from] ??= { main: [] };
    connections[from].main[branch] = [{ node: to, type: "main", index: 0 }];
  }
  writeWorkflow("huy-07-backup.json", {
    name: "Huy · 07 · Sao lưu và kiểm tra", nodes, connections, active: false,
    settings: { executionOrder: "v1", timezone: "Asia/Ho_Chi_Minh", executionTimeout: 14700,
      saveDataSuccessExecution: "none", saveDataErrorExecution: "all", saveManualExecutions: false },
  });
}
