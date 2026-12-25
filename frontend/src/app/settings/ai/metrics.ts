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

const reasons = new Map([
  ["LOCAL_TIMEOUT", "Quá thời gian chờ phản hồi"],
  ["LOCAL_UNAVAILABLE", "Không kết nối được dịch vụ AI"],
  ["LOCAL_BUSY", "Dịch vụ AI đang quá tải"],
  ["LOCAL_UNAUTHORIZED", "Không có quyền kết nối dịch vụ AI"],
  ["LOCAL_NOT_CONFIGURED", "Chưa thiết lập kết nối AI"],
  ["LOCAL_INVALID_REQUEST", "Yêu cầu không hợp lệ"],
  ["LOCAL_INVALID_RESPONSE", "Dữ liệu phản hồi không hợp lệ"],
  ["LOCAL_MODEL_MISSING", "Một hoặc nhiều mô hình chưa sẵn sàng"],
  ["LOCAL_INFERENCE_ERROR", "AI không xử lý được yêu cầu"],
  ["CLOUD_TIMEOUT", "Gemini quá thời gian chờ phản hồi"],
  ["CLOUD_UNAVAILABLE", "Không kết nối được Gemini"],
  ["CLOUD_INVALID_RESPONSE", "Dữ liệu từ Gemini không hợp lệ"],
]);

export function aiFailureReason(code: string, fallback = "Lỗi khác") {
  return reasons.get(code) ?? fallback;
}
