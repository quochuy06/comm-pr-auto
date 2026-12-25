import { normalizeKeyword } from "./keywordRules.js";
import { requiresRiskReview } from "./policy.js";

// The values are lookup keys from the reviewed FAQs, never customer-facing
// answers. The caller must still verify the active version for this Page.
const place = "Quán ở đâu?";
const hours = "Quán mở cửa mấy giờ?";
const visit = "Quán ở đâu và mở đến mấy giờ?";
const topics = [
  [place, /^(?:o dau|nam o dau|o dia chi nao|dia chi(?: la gi| o dau| cu the| (?:nhu )?the nao)?|dia diem|vi tri(?: o dau)?)$/],
  [hours, /^gio (?:mo cua|dong cua|hoat dong|phuc vu|lam viec)(?: la gi| (?:nhu )?the nao)?$/],
  [hours, /^(?:mo|dong|phuc vu)(?: cua)? (?:tu |den |toi |luc )?may (?:gio|h)(?: (?:den|toi) may (?:gio|h))?$/],
  [hours, /^(?:may (?:gio|h) (?:mo|dong)(?: cua)?|(?:mo|dong)(?: cua)? (?:luc|khi) nao)$/],
  [hours, /^(?:hom nay|mai|ngay mai|chu nhat|cuoi tuan|ngay le) (?:quan )?(?:co )?mo(?: cua)?(?: (?:den |toi |tu )?may gio)?$/],
  ["Xin map quán, chỉ đường tới Hiên được không?", /^(?:(?:link )?(?:map|google maps)|chi duong(?: (?:toi|den) hien)?|duong di)$/],
  ["Số điện thoại quán là gì?", /^(?:(?:so dien thoai|sdt|hotline|email|so lien lac|so lien he|cach lien he|thong tin lien he)(?: lien he)?(?: la gi| la bao nhieu| bao nhieu)?|lien he (?:bang cach nao|the nao))$/],
  ["Quán có Wi-Fi miễn phí không?", /^(?:wifi|wi-fi|wi fi)(?: (?:mien phi|free|co mien phi|co mat phi|mat phi))?$/],
  ["Có ổ cắm sạc laptop để học bài, làm việc không?", /^(?:cho (?:cam |cam dien )?sac|o (?:cam|dien|cam dien)(?: sac)?|cho cam dien|o sac)(?: (?:laptop|may tinh|dien thoai))?$/],
  ["Quán có điều hòa máy lạnh không?", /^(?:dieu hoa|may lanh|phong may lanh|phong dieu hoa|dieu hoa may lanh)$/],
  ["Quán có chỗ ngồi ngoài trời không?", /^(?:khu |khu vuc |cho |ban )?(?:ngoi )?ngoai troi$/],
  ["Quán có bao nhiêu chỗ ngồi?", /^(?:bao nhieu cho(?: ngoi)?|suc chua(?: toi da)?(?: the nao| bao nhieu(?: nguoi)?)?|chua duoc bao nhieu nguoi)$/],
  ["Để xe máy ở đâu?", /^(?:(?:cho|bai|mien phi) )?(?:gui|de|giu|do|dau) xe(?: may)?(?: o dau| mien phi| co mien phi| co mat phi| mat phi| phi bao nhieu)?$/],
  ["Quán có bãi đậu ô tô không?", /^(?:(?:cho|bai) )?(?:gui|de|giu|do|dau) (?:xe )?(?:o to|oto|xe hoi)$/],
  ["Quán cho đem mèo không?", /^(?:pet friendly|(?:cho |duoc |cho phep |cho khach )?(?:mang|dem|dan) (?:theo )?(?:meo|cho|cho meo|thu cung|pet)(?: theo| vao| vao quan| den quan)?)$/],
  ["Quán nhận chuyển khoản QR hay tiền mặt?", /^(?:(?:nhan|thanh toan|tra tien) (?:(?:bang|qua) )?)?(?:tien mat|chuyen khoan(?: qr)?|quet (?:ma )?qr|(?:ma )?qr)(?: hay tien mat)?$|^thanh toan (?:bang cach nao|the nao)$/],
  ["Quán có ship không?", /^(?:ship|giao hang|giao tan noi|phi (?:ship|giao hang)(?: la)? (?:bao nhieu|nhieu|bn)(?: tien)?)$/],
  ["Đổi mức đường đá được không?", /^(?:doi muc duong da|(?:chinh |giam )?(?:luong duong|luong da)|it (?:ngot|duong)(?: it da)?|it da)$/],
  ["Trong nhà có được hút thuốc không?", /^(?:trong nha )?(?:co )?(?:duoc |cho )?hut thuoc(?: la)?(?: trong nha)?$/],
];

function identify(part) {
  const request = part.trim()
    .replace(/^(?:ban )?co the (?=cho |gui )/, "")
    .replace(/^(?:cho (?:minh|em|anh|chi|toi) |(?:minh|em|anh|chi|toi) )?(?:xin hoi |hoi |xin |hoi xin |cho xin )?/, "")
    .replace(/^(?:(?:quan|ben) (?:minh|ban|em|anh|chi)|quan|hien|o day) /, "")
    .replace(/^co (?:(?:the|duoc) )?/, "")
    .replace(/ (?:voi|vay|nha|nhe|a|ha|the|ban oi|em oi)(?: (?:ban|em|shop))?(?: a)?$/, "")
    .replace(/ (?:(?:co )?duoc )?(?:khong|ko|k|hong)$/, "")
    .replace(/ (?:cua )?(?:quan(?: minh| ban| em)?|hien|ben minh|ben em)(?= (?:o dau|la gi|la bao nhieu|bao nhieu|(?:nhu )?the nao)$|$)/, "");
  return topics.find(([, pattern]) => pattern.test(request))?.[0];
}

export function cafeTopics(input) {
  if (typeof input !== "string" || input.length > 220 || !input.trim() || requiresRiskReview(input)) return null;
  const text = normalizeKeyword(input.normalize("NFC").replace(/mạng(?: không dây)?|internet/giu, "wifi")).replace(/[.!?]+$/, "").trim()
    .replace(/^(?:da |chao )?(?:quan oi|ban oi|hien oi|shop oi|em oi|chao quan|chao ban|hello|hi)[,!.]? /, "")
    .replace(/^(?:da,? )?cho (?:minh|em|anh|chi|toi) (?:xin )?hoi[,:]? /, "")
    .replace(/ (?:voi|vay|nhe|nha)(?: a)?$/, "");
  // Every clause must be accounted for. Never pick just the easiest part
  // of a mixed question, a complaint, an order or an unsupported condition.
  const parts = text.split(/\s*[,?!;.]+\s*(?:(?:va|voi) )?| (?:va|voi|hay la|&|roi) /);
  if (parts.length > 3) return null;
  const keys = new Set(parts.map(identify));
  if (keys.has(undefined)) return null;
  if (keys.has(place) && keys.has(hours)) {
    keys.delete(place);
    keys.delete(hours);
    return [visit, ...keys];
  }
  return [...keys];
}
