import { choice, text, HttpError } from "../lib/errors.js";
export const intents = ["INFORMATION", "PURCHASE", "COMPLAINT", "OTHER"];
export const issues = ["INFORMATION", "COMPLIMENT", "COMPLAINT", "SAFETY", "LEGAL", "OTHER"];

export function communityMetadata(result) {
  const hybrid = Object.hasOwn(result, "intent");
  const issueType = choice(result.issueType, issues, "Loại vấn đề");
  // Legacy WF01 supplies urgency explicitly. Hybrid assessments use risk.
  const urgency = choice(hybrid && !Object.hasOwn(result, "urgency") ? result.risk : result.urgency,
    ["LOW", "MEDIUM", "HIGH"], "Mức ưu tiên");
  return { issueType, urgency, ...(hybrid ? { intent: choice(result.intent, intents, "Ý định") } : {}) };
}

export function applyTriage(result, meta) {
  if (["SAFETY", "LEGAL"].includes(meta.issueType) || meta.urgency === "HIGH" ||
      result.sentiment === "CRISIS" || result.risk === "HIGH")
    return { ...result, risk: "HIGH", sensitive: true };
  if ((meta.issueType === "COMPLAINT" || meta.intent === "COMPLAINT") && result.risk === "LOW")
    return { ...result, risk: "MEDIUM" };
  return result;
}
export function crisisMetadata(result,evidence) {
  const ids=new Set((Array.isArray(evidence)?evidence:[]).map(e=>e.id));
  if(!Array.isArray(result.evidenceIds)||!result.evidenceIds.length||result.evidenceIds.length>20||new Set(result.evidenceIds).size!==result.evidenceIds.length||result.evidenceIds.some(id=>typeof id!=="string"||!ids.has(id)))throw new HttpError(400,"Thông cáo dẫn bằng chứng không hợp lệ.");
  if(!Array.isArray(result.verificationSteps)||!result.verificationSteps.length||result.verificationSteps.length>10)throw new HttpError(400,"Cần 1–10 bước xác minh.");
  return {evidenceIds:result.evidenceIds,verificationSteps:result.verificationSteps.map(x=>text(x,"Bước xác minh",1000))};
}
