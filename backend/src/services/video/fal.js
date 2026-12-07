import { HttpError } from "../../lib/errors.js";

const app = "https://queue.fal.run/alibaba/wan-3.0";
const maxBytes = 50 * 1024 * 1024;
export const falGenerationEnabled = () =>
  process.env.FAL_ENABLE_PAID_VIDEO === "true" && Boolean(process.env.FAL_KEY?.trim());

export function makeFalProvider(fetchImpl = fetch) {
  async function request(url, options = {}) {
    const key = process.env.FAL_KEY?.trim();
    if (!key) throw new HttpError(503, "Chưa cấu hình FAL_KEY cho backend.");
    return fetchImpl(url, {
      ...options,
      headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  }

  return {
    name: "fal",
    async createJob({ prompt, duration, aspectRatio }) {
      if (!falGenerationEnabled())
        throw new HttpError(503, "API Wan 3 tính phí chưa bật. Hãy dùng fal Sandbox để thử miễn phí.");
      const response = await request(app + "/text-to-video", {
        method: "POST",
        body: JSON.stringify({ prompt, duration, aspect_ratio: aspectRatio, resolution: "720p" }),
      });
      if (!response.ok)
        throw new HttpError(502, `fal từ chối yêu cầu tạo video (HTTP ${response.status}).`);
      const { request_id } = await response.json();
      if (typeof request_id !== "string" || !/^[\w-]+$/.test(request_id))
        throw new HttpError(502, "fal chưa xác nhận mã yêu cầu. Kiểm tra lịch sử fal trước khi tạo lại.");
      return { providerJobId: request_id };
    },
    async getJob(id) {
      const url = app + "/requests/" + encodeURIComponent(id);
      const status = await request(url + "/status");
      if (status.status === 404) return { status: "FAILED", error: "fal không tìm thấy tác vụ." };
      if (!status.ok) throw new HttpError(502, `Không đọc được trạng thái fal (HTTP ${status.status}).`);
      const data = await status.json();
      if (data.status === "IN_QUEUE") return { status: "QUEUED" };
      if (data.status === "IN_PROGRESS") return { status: "RUNNING" };
      if (data.status !== "COMPLETED") throw new HttpError(502, "Trạng thái hàng đợi fal chưa xác định.");
      if (data.error) return { status: "FAILED", error: "fal báo lỗi khi sinh video." };
      const result = await request(url);
      if ([400, 404, 422].includes(result.status))
        return { status: "FAILED", error: "fal báo lỗi khi sinh video." };
      if (!result.ok) throw new HttpError(502, `Chưa đọc được kết quả fal (HTTP ${result.status}).`);
      const { video } = await result.json();
      if (!video?.url) return { status: "FAILED", error: "Kết quả Wan 3 thiếu video." };
      return { status: "SUCCEEDED", videoUrl: video.url };
    },
    async fetchVideo(videoUrl) {
      const url = new URL(videoUrl);
      if (url.protocol !== "https:" || url.port || url.username || url.password ||
          !(url.hostname === "fal.media" || url.hostname.endsWith(".fal.media")))
        throw new HttpError(502, "Địa chỉ video nằm ngoài CDN fal.");
      const response = await fetchImpl(url.href, { redirect: "error", signal: AbortSignal.timeout(120_000) });
      if (!response.ok || !response.body) throw new HttpError(502, "Chưa tải được video từ fal.");
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw new HttpError(502, "Video fal vượt giới hạn 50 MB.");
        chunks.push(chunk);
      }
      return { bytes: Buffer.concat(chunks), mimeType: "video/mp4" };
    },
  };
}
