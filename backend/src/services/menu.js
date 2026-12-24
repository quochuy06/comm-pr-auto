import { normalizeKeyword } from "./keywordRules.js";

// The deployment stores reviewed menu PNGs in public media by content hash.
// Do not let the model or the inbound message pick a remote attachment.
export function menuImageUrl(reply) {
  if (typeof reply !== "string") return null;
  return reply.match(/(?:^|\s)(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)$/)?.[1] ?? null;
}

export function mentionsMenu(text) {
  return /\b(?:menu|thuc don|bang gia)\b/.test(normalizeKeyword(text));
}

// Match the entire request. An item price, a complaint or a second question
// must not be reduced to "please send the menu".
export function isMenuRequest(text) {
  const request = normalizeKeyword(text).replace(/[?!.]+$/, "").trim()
    .replace(/^(?:quan oi|ban oi|chao (?:ban|quan)|hi|hello),? /, "")
    .replace(/^(?:gui cho |gui |cho )?(?:(?:minh|em|anh|chi|toi) )?(?:xin )?(?:xem )?(?:anh |hinh )?/, "")
    .replace(/ (?:voi a|voi nhe|voi nha|voi|a|nhe|nha|di|duoc khong|duoc ko)$/, "");
  return /^(?:menu|thuc don|bang gia)(?: (?:cua )?(?:quan|hien|do uong|nuoc|banh))?$/.test(request) ||
    /^(?:quan )?co (?:menu|thuc don|bang gia) (?:khong|ko)$/.test(request);
}
