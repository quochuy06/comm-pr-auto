// The deployment stores reviewed menu PNGs in public media by content hash.
// Do not let the model or the inbound message pick a remote attachment.
export function menuImageUrl(reply) {
  if (typeof reply !== "string") return null;
  return reply.match(/(?:^|\s)(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)$/)?.[1] ?? null;
}
