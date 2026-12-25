export type Counts = {
  calls: number;
  succeeded: number;
  failed: number;
  fallbacks: number;
  avgLatencyMs: number | null;
  estimatedCostUsd: number | null;
};

export type Usage = {
  days: number;
  from: string;
  to: string;
  totals: Counts;
  models: (Counts & { provider: "ollama" | "gemini"; model: string })[];
  errors: { code: string; count: number }[];
  fallbackReasons: { code: string; count: number }[];
};

export function providerCalls(models: Usage["models"]) {
  const counts = { ollama: 0, gemini: 0 };
  for (const { provider, calls } of models) counts[provider] += calls;
  return counts;
}

export const number = (value: number) => value.toLocaleString("vi-VN");
export const latency = (ms: number | null) =>
  ms == null ? "Chưa đo" : number(ms) + " ms";

export function cost(usd: number | null) {
  if (usd == null || !Number.isFinite(usd) || usd < 0) return "Chưa đủ dữ liệu";
  if (usd > 0 && usd < 0.000001) return "< 0,000001 USD";
  return usd.toLocaleString("vi-VN", { maximumFractionDigits: 6 }) + " USD";
}

export function modelPurpose(model: string) {
  if (model === "bge-m3") return "Tìm kiếm tri thức";
  if (model === "qwen3:4b-instruct") return "Phân loại và soạn phản hồi";
  if (model?.startsWith("gemini-")) return "Hỏi đáp bằng Gemini";
  return "Mô hình khác";
}
