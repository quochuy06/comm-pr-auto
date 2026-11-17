import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// HOANG-WF03/04/05 (G1, one commit): knowledge ingest, knowledge check and
// grounded answer drafting. Each workflow receives a CONTRACT_V1 envelope,
// orchestrates metadata checks and AI review, then persists the verified
// callback to /api/webhooks/contract-v1. Webhooks ack on receipt (long jobs
// return the job id for polling); parsing and persistence stay in the backend.

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../workflows");
const AI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const BACKEND = "http://172.17.0.1:5000";
const TOKEN = { httpHeaderAuth: { id: "comm-pr-callback", name: "Comm PR Internal Token" } };
const GEMINI = { httpHeaderAuth: { id: "comm-pr-gemini", name: "Comm PR Gemini" } };

// Strip ```json fences without regex escaping pitfalls.
const STRIP = "const strip=s=>{const t=String.fromCharCode(96);let v=String(s||'').trim();" +
  "if(v.startsWith(t+t+t))v=v.slice(3);if(v.startsWith('json'))v=v.slice(4);v=v.trim();" +
  "if(v.endsWith(t+t+t))v=v.slice(0,-3);return v.trim();};";

const AIFAIL = "function aiFailure(r){const e=r&&r.error;if(!e)return null;const m=typeof e==='string'?e:(e.message||'');" +
  "const code=Number(e.status||e.httpCode||(e.response&&e.response.status)||(/^([0-9]{3})/.exec(m)||[])[1]);" +
  "if(code===429)return 'Gemini đã chạm hạn mức (HTTP 429). Hãy chờ hạn mức phục hồi rồi thử lại.';" +
  "if(code===503)return 'Gemini đang quá tải (HTTP 503). Hãy thử lại sau.';" +
  "if(code===401||code===403)return 'Gemini từ chối xác thực hoặc quyền truy cập. Kiểm tra credential và project.';" +
  "if(code===404)return 'Model Gemini không khả dụng cho project này. Kiểm tra GEMINI_MODEL.';" +
  "if(/timeout|timed out/i.test(m)||e.code==='ECONNABORTED')return 'Gemini quá thời gian chờ 60 giây. Hãy thử lại sau.';" +
  "return 'Không gọi được Gemini. Kiểm tra kết nối và cấu hình dịch vụ.';}";

const VALIDATE_IDS = (kind, contextCheck) =>
  "const b=$json.body;const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);" +
  "const ver=v=>Number.isSafeInteger(v)&&v>=1;" +
  "if(!b||b.contractVersion!==1||!id(b.jobId)||!id(b.attemptId)||!id(b.pageId)||!id(b.entityId)||!id(b.correlationId)||" +
  "!b.versions||!ver(b.versions.input)||!ver(b.versions.config)||!ver(b.versions.content)||!b.context||typeof b.context!=='object'||Array.isArray(b.context))" +
  "throw new Error('Invalid workflow input');" +
  "if(b.kind!==" + JSON.stringify(kind) + ")throw new Error('Wrong workflow kind');" +
  contextCheck + "return {json:{env:b}};";

const LIMIT_CONTEXT = "const e=$json.env;const raw=JSON.stringify(e.context);if(raw.length>30000)throw new Error('Context too large');" +
  "return {json:{...$json,startedAt:new Date().toISOString()}};";

const BUILD_CALLBACK = "const x=$json;const e=x.env;" +
  "const cb={contractVersion:1,jobId:e.jobId,attemptId:e.attemptId,kind:e.kind,pageId:e.pageId,entityId:e.entityId," +
  "correlationId:e.correlationId,versions:e.versions,context:e.context,status:x.status,sources:x.sources||[]};" +
  "if(x.status==='SUCCEEDED'||x.status==='PARTIAL'){cb.result=x.result;}else{cb.error=x.error;}return {json:cb};";

const FAILURE_RESULT = "const x=$json;const env=x.env||$('02 Validate identifiers').first().json.env;" +
  "const f=x.fail||{code:'WORKFLOW_ERROR',message:'Bước xử lý không hoàn tất; không có kết quả để lưu.'};" +
  "return {json:{env,status:'FAILED',error:{code:f.code,message:String(f.message).slice(0,1000)},sources:[]}};";

function scaffold(name, webhookPath, timeout) {
  const nodes = [], connections = {};
  const add = (nodeName, type, parameters, extra = {}) => {
    nodes.push({
      id: `g1-${nodes.length + 1}`, name: nodeName,
      type: `n8n-nodes-base.${type}`,
      typeVersion: type === "httpRequest" ? 4.2 : type === "webhook" || type === "code" ? 2 : type === "if" ? 2.2 : 1,
      position: [(nodes.length % 6) * 260, Math.floor(nodes.length / 6) * 240],
      parameters, ...extra,
    });
    return nodeName;
  };
  const link = (from, to, branch = 0) => {
    connections[from] ??= { main: [] };
    connections[from].main[branch] ??= [];
    connections[from].main[branch].push({ node: to, type: "main", index: 0 });
  };
  add("01 Receive request", "webhook", {
    httpMethod: "POST", path: webhookPath,
    authentication: "headerAuth", responseMode: "onReceived", options: {},
  }, { webhookId: `comm-pr-${webhookPath}`, credentials: TOKEN });
  return { nodes, connections, add, link, name, timeout };
}

function ifNode(w, nodeName, expression) {
  return w.add(nodeName, "if", {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{ id: nodeName, leftValue: expression, rightValue: true,
        operator: { type: "boolean", operation: "true", singleValue: true } }],
      combinator: "and",
    },
    options: {},
  });
}

function httpStep(w, nodeName, urlPath) {
  return w.add(nodeName, "httpRequest", {
    method: "POST", url: `${BACKEND}/api/workflow-internal/knowledge/${urlPath}`,
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json.request) }}",
    options: { timeout: 60000 },
  }, { credentials: TOKEN, continueOnFail: true });
}

// Wrap the previous code node so it also produces the Gemini request body.
function geminiAfter(w, nodeName, promptKey) {
  const prior = w.nodes.at(-1);
  prior.parameters.jsCode = "const prepared = (() => { " + prior.parameters.jsCode +
    " })(); prepared.json.requestBody={contents:[{parts:[{text:prepared.json." + promptKey +
    "}]}],generationConfig:{responseMimeType:\"application/json\",temperature:0.2,maxOutputTokens:4096}}; return prepared;";
  return w.add(nodeName, "httpRequest", {
    method: "POST", url: AI_URL,
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json.requestBody) }}",
    options: { timeout: 60000 },
  }, { credentials: GEMINI, continueOnFail: true });
}

function finish(w, file) {
  const callback = w.nodes.find((n) => n.parameters?.jsCode === BUILD_CALLBACK);
  const persistName = `${String(w.nodes.length + 1).padStart(2, "0")} Persist contract callback`;
  w.nodes.push({
    id: `g1-${w.nodes.length + 1}`, name: persistName,
    type: "n8n-nodes-base.httpRequest", typeVersion: 4.2,
    position: [(w.nodes.length % 6) * 260, Math.floor(w.nodes.length / 6) * 240],
    parameters: {
      method: "POST", url: `${BACKEND}/api/webhooks/contract-v1`,
      authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
      sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json) }}",
      options: { timeout: 30000 },
    },
    credentials: TOKEN, continueOnFail: true,
  });
  w.link(callback.name, persistName);
  const workflow = {
    name: w.name, nodes: w.nodes, connections: w.connections,
    settings: {
      executionOrder: "v1", executionTimeout: w.timeout,
      saveDataErrorExecution: "all", saveDataSuccessExecution: "all",
      timezone: "Asia/Ho_Chi_Minh",
    },
    active: false,
  };
  fs.writeFileSync(path.join(out, file), JSON.stringify(workflow, null, 2) + "\n");
  console.log(file, workflow.nodes.length + " nodes");
}

// ───────────────────────── HOANG-WF03 · Tiếp nhận tài liệu ───────────────────
function buildIngest() {
  const w = scaffold("Hoàng · 03 · Tiếp nhận tài liệu", "ingest-document", 240);
  w.add("02 Validate identifiers", "code", { jsCode: VALIDATE_IDS("knowledge.ingest",
    "if(!id(b.context.documentId)||Object.keys(b.context).length!==1)throw new Error('Invalid ingest context');") });
  w.add("03 Limit context", "code", { jsCode: LIMIT_CONTEXT });
  w.add("04 Build metadata request", "code", { jsCode:
    "const e=$json.env;return {json:{env:e,request:{documentId:e.context.documentId,pageId:e.pageId}}};" });
  httpStep(w, "05 Fetch document metadata", "document-meta");
  w.add("06 Validate metadata", "code", { jsCode:
    "const x=$json;const env=$('02 Validate identifiers').first().json.env;const r=x.data;" +
    "if(!r||!r.document||!r.sourceFile)return {json:{env,fail:{code:'SOURCE_MISSING',message:'Tài liệu chưa có tệp nguồn hợp lệ.'}}};" +
    "if(r.document.archived)return {json:{env,fail:{code:'DOCUMENT_ARCHIVED',message:'Tài liệu đã lưu trữ; không xử lý tiếp.'}}};" +
    "const f=r.sourceFile;if(!Number.isSafeInteger(f.sizeBytes)||f.sizeBytes<=0||f.sizeBytes>5*1024*1024)" +
    "return {json:{env,fail:{code:'FILE_TOO_LARGE',message:'Tệp rỗng hoặc vượt giới hạn 5 MB.'}}};" +
    "if(!/^[a-f0-9]{64}$/.test(f.sha256||''))return {json:{env,fail:{code:'CHECKSUM_INVALID',message:'Checksum tệp nguồn không hợp lệ.'}}};" +
    "return {json:{env,meta:r}};" });
  ifNode(w, "07 Metadata valid", "={{ !$json.fail }}");
  w.add("08 Build parse request", "code", { jsCode:
    "const x=$json;return {json:{env:x.env,request:{documentId:x.env.context.documentId,pageId:x.env.pageId}}};" });
  httpStep(w, "09 Parse with backend", "extract");
  w.add("10 Validate extraction", "code", { jsCode:
    "const x=$json;const env=$('02 Validate identifiers').first().json.env;const r=x.data;" +
    "if(!r||r.extractionStatus!=='OK'||typeof r.text!=='string'||!r.text.trim())" +
    "return {json:{env,fail:{code:'EXTRACTION_FAILED',message:(r&&r.reason)||'Không trích xuất được văn bản từ tệp.'}}};" +
    "return {json:{env,raw:r.text}};" });
  ifNode(w, "11 Extraction ok", "={{ !$json.fail }}");
  w.add("12 Normalize and chunk", "code", { jsCode:
    "const x=$json;const clean=String(x.raw).replace(/\\r\\n/g,'\\n').replace(/[ \\t]+/g,' ').replace(/\\n{3,}/g,'\\n\\n').trim();" +
    "if(!clean)return {json:{env:x.env,fail:{code:'EMPTY_TEXT',message:'Văn bản rỗng sau chuẩn hóa.'}}};" +
    "const chunks=[];let rest=clean;while(rest.length&&chunks.length<500){" +
    "let cut=rest.length<=1200?rest.length:rest.lastIndexOf(' ',1200);if(cut<200)cut=1200;" +
    "const piece=rest.slice(0,cut).trim();if(piece)chunks.push({ordinal:chunks.length+1,text:piece,locator:'workflow:upload#'+(chunks.length+1)});" +
    "rest=rest.slice(cut).trim();}" +
    "if(!chunks.length||chunks.length>500)return {json:{env:x.env,fail:{code:'CHUNKING_FAILED',message:'Tách đoạn không hợp lệ.'}}};" +
    "return {json:{env:x.env,chunks}};" });
  ifNode(w, "13 Chunking ok", "={{ !$json.fail }}");
  w.add("14 Build draft request", "code", { jsCode:
    "const x=$json;return {json:{env:x.env,request:{documentId:x.env.context.documentId,pageId:x.env.pageId,chunks:x.chunks}}};" });
  httpStep(w, "15 Persist draft chunks", "drafts");
  w.add("16 Build ingest result", "code", { jsCode:
    "const x=$json;const env=$('02 Validate identifiers').first().json.env;const r=x.data;" +
    "if(!r||!r.versionId||!Number.isSafeInteger(r.chunkCount))" +
    "return {json:{env,status:'FAILED',error:{code:'DRAFT_SAVE_FAILED',message:'Không lưu được bản nháp.'},sources:[]}};" +
    "return {json:{env,status:'SUCCEEDED',result:{documentId:env.context.documentId,extractionStatus:'OK',chunkCount:r.chunkCount,versionId:r.versionId},sources:[]}};" });
  w.add("17 Build failure result", "code", { jsCode: FAILURE_RESULT });
  w.add("18 Build callback", "code", { jsCode: BUILD_CALLBACK });
  w.link("01 Receive request", "02 Validate identifiers");
  w.link("02 Validate identifiers", "03 Limit context");
  w.link("03 Limit context", "04 Build metadata request");
  w.link("04 Build metadata request", "05 Fetch document metadata");
  w.link("05 Fetch document metadata", "06 Validate metadata");
  w.link("06 Validate metadata", "07 Metadata valid");
  w.link("07 Metadata valid", "08 Build parse request", 0);
  w.link("07 Metadata valid", "17 Build failure result", 1);
  w.link("08 Build parse request", "09 Parse with backend");
  w.link("09 Parse with backend", "10 Validate extraction");
  w.link("10 Validate extraction", "11 Extraction ok");
  w.link("11 Extraction ok", "12 Normalize and chunk", 0);
  w.link("11 Extraction ok", "17 Build failure result", 1);
  w.link("12 Normalize and chunk", "13 Chunking ok");
  w.link("13 Chunking ok", "14 Build draft request", 0);
  w.link("13 Chunking ok", "17 Build failure result", 1);
  w.link("14 Build draft request", "15 Persist draft chunks");
  w.link("15 Persist draft chunks", "16 Build ingest result");
  w.link("16 Build ingest result", "18 Build callback");
  w.link("17 Build failure result", "18 Build callback");
  finish(w, "hoang-03-document-ingest.json");
}

export function buildHoangG1() {
  buildIngest();
}
