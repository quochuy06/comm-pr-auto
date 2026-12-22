import db from "../prisma.js";
import { HttpError } from "../lib/errors.js";

export const usageAction = "HYBRID_AI_ATTEMPT";
const actor = "hybrid-ai";

// A price is usable only for the exact served model and a complete,
// unambiguous set of billable token counts. Never apply today's rate to history.
export function estimateUsd(model, usage, config = process.env.HYBRID_AI_GEMINI_PRICE) {
  if (!usage || !config) return null;
  let rate;
  try { rate = JSON.parse(config); } catch { return null; }
  const { promptTokenCount: input, candidatesTokenCount: output, totalTokenCount: total } = usage;
  if (rate?.model !== model || ![rate.inputPerMillion, rate.outputPerMillion].every(n => Number.isFinite(n) && n > 0) ||
      ![input, output, total].every(n => Number.isSafeInteger(n) && n > 0) ||
      input + output !== total || usage.cachedContentTokenCount || usage.thoughtsTokenCount || usage.toolUsePromptTokenCount)
    return null;
  const cost = (input * rate.inputPerMillion + output * rate.outputPerMillion) / 1e6;
  return Number.isFinite(cost) && cost > 0 ? cost : null;
}

export async function saveAttempt(entry, usage, client = db) {
  if (!process.env.DATABASE_URL) return; // Standalone bridge checks need no database.
  const { requestId, task, provider, model, attemptedModel, latencyMs, status, errorCode, fallbackReason } = entry;
  const estimatedCostUsd = provider === "gemini" && model ? estimateUsd(model, usage) : null;
  try {
    await client.auditLog.create({ data: {
      actor, action: usageAction, entityId: requestId,
      detail: JSON.stringify({ task, provider, model, attemptedModel, latencyMs, status, errorCode, fallbackReason, estimatedCostUsd }),
    } });
  } catch {
    // A statistics outage must never trigger another inference or cloud retry.
    console.warn("Không ghi được thống kê lượt gọi Hybrid AI.");
  }
}

function counts(rows) {
  let calls = 0, failed = 0, fallbacks = 0, elapsed = 0, cost = 0, priced = 0;
  for (const row of rows) {
    calls += row.calls;
    if (row.error) failed += row.calls;
    if (row.reason) fallbacks += row.calls;
    elapsed += row.elapsed;
    priced += row.priced;
    cost += row.cost ?? 0;
  }
  return { calls, succeeded: calls - failed, failed, fallbacks,
    avgLatencyMs: calls ? Math.round(elapsed / calls) : null,
    estimatedCostUsd: calls && priced === calls ? cost : null };
}

function frequencies(rows, field) {
  const codes = new Map();
  for (const row of rows) {
    const code = row[field];
    if (code) codes.set(code, (codes.get(code) ?? 0) + row.calls);
  }
  return Array.from(codes, ([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export async function hybridUsage(client, period = "7", to = new Date()) {
  if (!["1", "7", "30"].includes(period)) throw new HttpError(400, "Chọn 1, 7 hoặc 30 ngày.");
  const days = Number(period);
  const from = new Date(to.getTime() - days * 86400000);
  // Aggregate at the database, without returning prompts or request IDs.
  const rows = await client.$queryRaw`
    SELECT item->>'provider' AS provider, COALESCE(item->>'model', item->>'attemptedModel') AS model,
      item->>'errorCode' AS error, item->>'fallbackReason' AS reason,
      count(*)::int AS calls, sum((item->>'latencyMs')::int)::float8 AS elapsed,
      count(item->>'estimatedCostUsd')::int AS priced, sum((item->>'estimatedCostUsd')::numeric)::float8 AS cost
    FROM (
      SELECT detail::jsonb AS item FROM "AuditLog"
      WHERE action = ${usageAction} AND actor = ${actor}
        AND "createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC')
        AND "createdAt" < (${to}::timestamptz AT TIME ZONE 'UTC')
    ) events GROUP BY 1, 2, 3, 4 ORDER BY 1, 2`;
  const groups = new Map();
  for (const row of rows) {
    const key = row.provider + "/" + row.model;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const models = Array.from(groups.values(), group => ({
    provider: group[0].provider, model: group[0].model, ...counts(group),
  })).sort((a, b) => b.calls - a.calls);
  return { days, from, to, totals: counts(rows), models,
    errors: frequencies(rows, "error"), fallbackReasons: frequencies(rows, "reason") };
}
