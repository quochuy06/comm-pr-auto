import axios from "axios";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { imageType, mediaDir } from "./images.js";

const limit = 6 * 1024 * 1024;
export const importedTopic = "Bài Facebook đồng bộ từ Page";

// Meta's full_picture URLs expire. Keep only the local copy, never a signed
// URL, and never forward the Graph token or follow an untrusted redirect.
export async function saveFacebookPreview(db, postId, pageId, remote, { get = axios.get, dir = mediaDir } = {}) {
  if (!/^\d+$/.test(pageId) || remote.from?.id !== pageId ||
    !new RegExp(`^${pageId}_\\d+$`).test(remote.id) || typeof remote.full_picture !== "string") return false;
  let url;
  try { url = new URL(remote.full_picture); } catch { return false; }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
    !url.hostname.endsWith(".fbcdn.net")) return false;

  const where = {
    id: postId, topic: importedTopic, status: "PUBLISHED", latestJobId: null,
    bannerUrl: null, imageStatus: "PENDING", imageReviewStatus: "NOT_REVIEWED",
    schedule: { is: { pageId, externalPostId: remote.id, target: "FACEBOOK", status: "PUBLISHED", attemptedAt: null } },
  };
  if (!await db.post.findFirst({ where, select: { id: true } })) return false;
  const { data } = await get(url.href, {
    responseType: "arraybuffer", timeout: 8000, signal: AbortSignal.timeout(10000),
    maxContentLength: limit, maxRedirects: 0, proxy: false,
  });
  const type = Buffer.isBuffer(data) && data.length <= limit && imageType(data);
  if (!type) return false;
  const name = randomUUID() + "." + type.ext;
  const file = path.join(dir, name);
  await mkdir(dir, { recursive: true });
  await writeFile(file, data, { flag: "wx", mode: 0o644 });
  // A concurrent import or manual edit must win. Do not alter review,
  // publication or scheduling state, even for an already published post.
  const result = await db.post.updateMany({
    where, data: { bannerUrl: "/media/" + name, imageStatus: "VERIFIED", imageError: null },
  });
  if (!result.count) await unlink(file);
  return result.count === 1;
}
