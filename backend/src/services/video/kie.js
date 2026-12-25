import { HttpError } from "../../lib/errors.js";
import { checkKieMediaTools } from "./kieMedia.js";

const API = "https://api.kie.ai/api/v1";
const MODEL = "grok-imagine/text-to-video";
const CDN_HOSTS = new Set(["tempfile.aiquickdraw.com", "file.aiquickdraw.com"]);
const MAX_BYTES = 50 * 1024 * 1024;
export const KIE_CREDITS_PER_SECOND = 4.5; // Grok Imagine, 720p
export const kieGenerationEnabled = () =>
  process.env.KIE_ENABLE_VIDEO === "true" && Boolean(process.env.KIE_API_KEY?.trim());

export function makeKieProvider(fetchImpl = fetch, checkMedia = checkKieMediaTools) {
  // Kie can return an application error inside HTTP 200. Never forward its
  // raw msg or failMsg to the job log, as those can include request data.
  async function request(path, error, timeout, body) {
    const key = process.env.KIE_API_KEY?.trim();
    if (!key) throw new HttpError(503, "Chưa cấu hình KIE_API_KEY cho backend.");
    let response, result;
    try {
      response = await fetchImpl(API + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeout),
        redirect: "error",
      });
      if (response.ok) result = await response.json();
    } catch {
      throw new HttpError(502, error);
    }
    const code = response.ok ? result?.code : response.status;
    if (code === 401 || code === 403) throw new HttpError(503, "Kie.ai từ chối khóa API hoặc quyền truy cập.");
    if (code === 402) throw new HttpError(402, "Không đủ credit Kie.ai.");
    if (code === 429) throw new HttpError(429, "Kie.ai đang giới hạn số yêu cầu.");
    if (code !== 200) throw new HttpError(502, error);
    return result.data;
  }

  return {
    name: "kie",
    async createJob({ prompt, duration, aspectRatio }) {
      if (!kieGenerationEnabled()) throw new HttpError(503, "Chưa bật tạo video Grok Imagine qua Kie.ai.");
      if (!Number.isInteger(duration) || duration < 6 || duration > 30)
        throw new HttpError(400, "Grok Imagine hỗ trợ video từ 6 đến 30 giây.");

      await checkMedia();
      // Keep both calls within the workflow's 45 s submit timeout. The
      // balance is account-wide, so it must be checked just before the POST.
      const checkError = "Chưa xác minh được số dư Kie.ai. Chưa gửi yêu cầu tạo video.";
      const credits = await request("/chat/credit", checkError, 10_000);
      const required = duration * KIE_CREDITS_PER_SECOND;
      if (!Number.isFinite(credits)) throw new HttpError(502, checkError);
      if (credits < required) throw new HttpError(402, `Kie.ai không đủ ${required} credit để tạo video.`);

      const submitError = "Chưa nhận được mã tác vụ Grok. Kiểm tra lịch sử Kie.ai trước khi tạo lại.";
      const data = await request("/jobs/createTask", submitError, 30_000, {
        model: MODEL,
        input: { prompt, aspect_ratio: aspectRatio, duration, resolution: "720p", mode: "normal", nsfw_checker: true },
      });
      if (typeof data?.taskId !== "string" || !/^[\w-]{1,256}$/.test(data.taskId))
        throw new HttpError(502, submitError);
      return { providerJobId: data.taskId };
    },

    async getJob(id) {
      const data = await request(
        "/jobs/recordInfo?taskId=" + encodeURIComponent(id), "Chưa đọc được trạng thái tác vụ Kie.ai.", 30_000,
      );
      if (!data || (data.taskId != null && data.taskId !== id) || (data.model != null && data.model !== MODEL))
        throw new HttpError(502, "Thông tin tác vụ Kie.ai không khớp.");
      switch (data.state) {
        case "waiting":
        case "queuing": return { status: "QUEUED" };
        case "generating": return { status: "RUNNING" };
        case "fail": return { status: "FAILED", error: "Kie.ai báo lỗi khi tạo video Grok Imagine." };
        case "success": {
          let result;
          try {
            result = JSON.parse(data.resultJson);
          } catch {
            throw new HttpError(502, "Chưa đọc được kết quả video Kie.ai.");
          }
          const urls = result?.resultUrls;
          if (!Array.isArray(urls) || typeof urls[0] !== "string" || !urls[0])
            throw new HttpError(502, "Kết quả Kie.ai chưa có đường dẫn video.");
          return { status: "SUCCEEDED", videoUrl: urls[0] };
        }
        default: throw new HttpError(502, "Trạng thái tác vụ Kie.ai chưa xác định.");
      }
    },

    async fetchVideo(videoUrl) {
      // Fetch the signed URL directly, without sending the API key to the CDN.
      const url = URL.parse(videoUrl);
      if (!url || url.protocol !== "https:" || url.port || url.username || url.password || !CDN_HOSTS.has(url.hostname))
        throw new HttpError(502, "Địa chỉ video nằm ngoài CDN Kie.ai.");
      // Leave time for status, two probes and conversion inside the 210s workflow poll.
      const response = await fetchImpl(url.href, { signal: AbortSignal.timeout(60_000), redirect: "error" });
      if (!response.ok || !response.body) throw new HttpError(502, "Chưa tải được video từ Kie.ai.");
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new HttpError(502, "Video Kie.ai vượt giới hạn 50 MB.");
        chunks.push(chunk);
      }
      return { bytes: Buffer.concat(chunks), mimeType: "video/mp4" };
    },
  };
}
