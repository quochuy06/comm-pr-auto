import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { menuImageUrl } from "./menu.js";

// Keep reusable attachment IDs private, across backend releases. An ID belongs
// to one Page and one exact file. Never fetch media from an inbound URL.
export function menuAttachments(root = resolve("storage")) {
  const dir = join(root, "messenger-attachments");
  const uploads = new Map();
  const valid = id => typeof id === "string" && /^[0-9]{1,64}$/.test(id);

  async function prepare(pageId, url, request) {
    if (!valid(pageId) || !url || menuImageUrl(url) !== url) throw new Error("Invalid menu source");
    const name = url.split("/").at(-1);
    const bytes = await readFile(join(root, "media", name));
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (name !== `hien-menu-${digest.slice(0, 10)}.png` || bytes.length > 6 * 1024 * 1024 ||
        bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw new Error("Invalid menu file");
    const file = join(dir, `${pageId}-${digest}.id`);
    const cached = async () => {
      try { return (await readFile(file, "utf8")).trim(); }
      catch (e) { if (e.code !== "ENOENT") throw e; }
    };
    async function load() {
      const existing = await cached();
      if (valid(existing)) return existing;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const form = new FormData();
      form.set("message", JSON.stringify({ attachment: { type: "image", payload: { is_reusable: true } } }));
      form.set("filedata", new Blob([bytes], { type: "image/png" }), name);
      const { attachment_id: id } = await request(`${pageId}/message_attachments`, form);
      if (!valid(id)) throw new Error("Missing attachment ID");
      const tmp = file + "." + randomUUID();
      try {
        await writeFile(tmp, id, { flag: "wx", mode: 0o600 });
        await rename(tmp, file);
      } finally {
        await unlink(tmp).catch(() => {});
      }
      return id;
    }
    if (!uploads.has(file)) uploads.set(file, load().finally(() => uploads.delete(file)));
    const id = await uploads.get(file);
    // Invalidate only for the next request. Never repeat a message POST.
    return { id, invalidate: async () => { if (await cached() === id) await unlink(file); } };
  }
  return { prepare };
}

export const messengerMenus = menuAttachments();
