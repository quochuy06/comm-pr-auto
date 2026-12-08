import { createFacebookClient, createFacebookRequest, facebookConfig, FacebookError } from "../facebook.js";

const isId = (value) => typeof value === "string" && /^\d{1,30}$/.test(value);
const uploadHost = "https://rupload.facebook.com";

function verifyUploadUrl(raw, id) {
  const url = typeof raw === "string" && URL.canParse(raw) ? new URL(raw) : null;
  const video = url?.pathname.match(/^\/video-upload\/(?:v[0-9]+\.[0-9]+\/)?([0-9]+)$/)?.[1];
  if (url?.origin !== uploadHost || url.username || url.password || url.search || url.hash || video !== id)
    throw new FacebookError("Meta trả về địa chỉ tải video không hợp lệ.");
}

export function createFacebookVideoClient(config = facebookConfig(), fetchImpl = fetch) {
  const { identity, pageId } = createFacebookClient(config, fetchImpl);
  const request = createFacebookRequest(config, fetchImpl);
  const edge = `${pageId}/video_reels`;
  const pathFor = (id) => {
    if (!isId(id)) throw new FacebookError("ID video Facebook không hợp lệ.");
    return id;
  };

  return {
    identity,
    pageId,
    async start() {
      const response = await request(edge, new URLSearchParams({ upload_phase: "start" }));
      const id = pathFor(response.video_id);
      verifyUploadUrl(response.upload_url, id);
      return id;
    },
    async upload(id, bytes, offset) {
      // Meta can return an upload API version newer than the Graph version
      // used to start the session. The stable URL also works after a restart.
      const url = `${uploadHost}/video-upload/${pathFor(id)}`;
      let response, body;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `OAuth ${config.token}`,
            "Content-Type": "application/octet-stream",
            offset: String(offset),
            file_size: String(bytes.length),
          },
          body: bytes.subarray(offset),
          redirect: "error",
          signal: AbortSignal.timeout(55_000),
        });
        body = await response.json();
      } catch {
        throw new FacebookError("Chưa nhận được xác nhận tải MP4 từ Meta.", true);
      }
      if (!response.ok || body?.success !== true)
        throw new FacebookError("Meta chưa xác nhận MP4 đã tải đủ.", true, { httpStatus: response.status });
    },
    async publish(id, caption) {
      const response = await request(edge, new URLSearchParams({
        video_id: pathFor(id), upload_phase: "finish", video_state: "PUBLISHED",
        is_ai_generated: "true",
        ...(caption ? { description: caption } : {}),
      }));
      if (response?.success !== true)
        throw new FacebookError("Chưa rõ Meta đã nhận lệnh đăng video hay chưa.", true);
      const postId = response.post_id;
      if (isId(postId)) return `${pageId}_${postId}`;
      return typeof postId === "string" && new RegExp(`^${pageId}_\\d+$`).test(postId) ? postId : null;
    },
    async status(id) {
      const response = await request(`${pathFor(id)}?fields=status`);
      if (response.id !== id || !response.status || typeof response.status !== "object")
        throw new FacebookError("Meta chưa trả trạng thái của đúng video.");
      return response.status;
    },
    async listedReel(id, attemptedAt) {
      const query = new URLSearchParams({
        since: String(Math.floor(attemptedAt.getTime() / 1000) - 60), limit: "100",
      });
      const response = await request(`${edge}?${query}`);
      if (!Array.isArray(response.data))
        throw new FacebookError("Meta chưa trả danh sách Reels đã đăng của Page.");
      return response.data.some((reel) => reel.id === pathFor(id));
    },
  };
}
