import { HttpError } from "../../lib/errors.js";
import { agnesProvider } from "./agnes.js";
import { makeFalProvider, falGenerationEnabled } from "./fal.js";
import { KIE_CREDITS_PER_SECOND, kieGenerationEnabled, makeKieProvider } from "./kie.js";
import { mockProvider } from "./mock.js";

// Provider interface for AI video generation (HOANG-API04):
//   createJob({ prompt, duration, width, height }) -> { providerJobId }
//   getJob(providerJobId) -> { status: "RUNNING"|"SUCCEEDED"|"FAILED", videoUrl?, error? }
//   fetchVideo(videoUrl, params) -> { bytes, mimeType? }
// The provider job ID must be persisted before the first poll. Once a job has a
// provider job ID, never call createJob again for it: recovery means polling the
// old provider job, not submitting a new (billable) generation.
const providers = { fal: makeFalProvider(), kie: makeKieProvider(), agnes: agnesProvider, mock: mockProvider };

export function getVideoProvider(name = process.env.VIDEO_PROVIDER || "fal") {
  if (!Object.hasOwn(providers, name)) throw new HttpError(503, "Nhà cung cấp video chưa được hỗ trợ.");
  return providers[name];
}

export function videoGenerationOptions() {
  const { name } = getVideoProvider();
  if (name === "kie") return {
    provider: name,
    enabled: kieGenerationEnabled(),
    minDuration: 6,
    maxDuration: 30,
    creditsPerSecond: KIE_CREDITS_PER_SECOND,
  };
  return {
    provider: name,
    enabled: name !== "fal" || falGenerationEnabled(),
    maxDuration: name === "agnes" ? 15 : 30,
  };
}

export function requireVideoGeneration(expectedProvider) {
  const { enabled, provider } = videoGenerationOptions();
  if (!enabled)
    throw new HttpError(503, provider === "kie"
      ? "Chưa bật tạo video Grok Imagine qua Kie.ai."
      : "API Wan 3 tính phí đang tắt. Hãy kiểm tra lượt miễn phí trong fal Sandbox.");
  // Reject stale Studio tabs. Older clients predate Kie and cannot consent to a Kie charge.
  if ((expectedProvider !== undefined || provider === "kie") && expectedProvider !== provider)
    throw new HttpError(409, "Nhà cung cấp video đã thay đổi. Hãy tải lại Studio và kiểm tra chi phí trước khi tạo.");
  return getVideoProvider(provider);
}
