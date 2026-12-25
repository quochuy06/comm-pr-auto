import { normalizeKeyword } from "./keywordRules.js";

// The deployment stores reviewed menu PNGs in public media by content hash.
// Do not let the model or the inbound message pick a remote attachment.
export function menuImageUrl(reply) {
  if (typeof reply !== "string") return null;
  return reply.match(/(?:^|\s)(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)$/)?.[1] ?? null;
}

// Match the entire request. An item price, a complaint or a second question
// must not be reduced to "please send the menu".
export function isMenuRequest(text) {
  const request = normalizeKeyword(text).replace(/[?!.]+$/, "").trim()
    .replace(/^(?:quan oi|ban oi|hien oi|shop oi|chao (?:ban|quan)|hi|hello),? /, "")
    .replace(/^(?:cho )?(?:minh|em|anh|chi|toi) (?:muon (?:xem|biet)|hoi|xin hoi) /, "")
    .replace(/^(?:gui cho |gui |cho )?(?:(?:minh|em|anh|chi|toi) )?(?:xin )?(?:xem )?(?:anh |hinh )?/, "")
    .replace(/ (?:voi a|voi nhe|voi nha|voi|a|nhe|nha|di|duoc khong|duoc ko|vay a|vay|the)$/, "");
  return /^(?:menu|thuc don|bang gia)(?: (?:cua )?(?:quan(?: minh| ban| em)?|ben minh|ben em|hien|do uong|nuoc|banh|o day))?(?: (?:nhu the nao|the nao|ra sao|co gi|gom nhung gi|co nhung (?:mon )?gi|co nhung mon nao))?$/.test(request) ||
    /^(?:quan(?: minh| ban| em)? |ben minh |ben em )?co (?:menu|thuc don|bang gia) (?:khong|ko)$/.test(request) ||
    /^(?:quan(?: minh)?|ben minh|o day) co (?:nhung )?(?:mon|do uong) (?:gi|nao)$/.test(request);
}
