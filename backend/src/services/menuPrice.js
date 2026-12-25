import { normalizeKeyword } from "./keywordRules.js";

// Names only. Prices belong to the Page's current approved documents.
const drinks = [
  ["Cà phê phin nóng", "ca phe phin", "phin nong", "phin"],
  ["Cà phê đen đá", "ca phe den", "den da", "den", "black coffee"],
  ["Cà phê sữa đá", "ca phe sua", "sua da", "nau da", "ca phe nau da"],
  ["Bạc xỉu", "bac siu", "bacxiu", "bacsiu"],
  ["Cà phê muối"], ["Cà phê trứng"], ["Cà phê dừa"],
  ["Espresso", "ca phe espresso"], ["Americano", "ca phe americano"], ["Latte", "ca phe latte"],
  ["Cappuccino", "capuchino", "capuccino"], ["Mocha", "moca", "ca phe mocha"],
  ["Caramel macchiato", "caramel machiato"],
  ["Latte sữa yến mạch", "latte yen mach", "oat latte", "oat milk latte", "latte sua hat yen mach"],
  ["Trà vải"], ["Trà tắc sả", "tra quat sa"], ["Trà ổi hồng", "tra oi"], ["Trà đào cam sả", "tra dao"],
  ["Trà dâu tây", "tra dau"], ["Trà trái cây theo mùa", "tra trai cay"],
  ["Matcha latte", "latte matcha"], ["Ca cao sữa"], ["Ca cao kem muối"],
  ["Matcha đá xay"], ["Sô cô la đá xay"],
  ["Nước ép cam", "ep cam", "cam ep"], ["Nước ép dứa", "nuoc ep thom", "ep dua", "ep thom"],
  ["Nước ép dưa hấu", "ep dua hau", "dua hau ep"], ["Sinh tố xoài", "st xoai"], ["Sinh tố bơ dừa", "st bo dua"],
];
const cakes = [
  ["Tart trứng", "tart"], ["Bánh quy sô cô la chip", "cookie so co la chip", "cookie", "banh quy"],
  ["Muffin chuối sô cô la", "muffin chuoi", "muffin"],
  ["Brownie sô cô la", "brownie"], ["Bánh sừng bò hạnh nhân", "croissant hanh nhan", "croissant", "banh sung bo"],
  ["Bánh cuộn quế", "cinnamon roll"], ["Bông lan trứng muối"], ["Mousse chanh dây", "mousse chanh leo"],
  ["Tiramisu"], ["Bánh chuối nướng"],
];
const names = new Map();
for (const [name, ...aliases] of [...drinks, ...cakes]) {
  for (const alias of [normalizeKeyword(name), ...aliases])
    names.set(alias.replace("so co la", "socola"), name);
}
const pastry = new Set(cakes.map(([name]) => name));
const servingPattern = /^(?:1|mot) ?(ly|coc|phan|cai|mieng) | (?:1|mot) ?(ly|coc|phan|cai|mieng)$/;

// Strip only whole, known courtesies and price questions. Any unconsumed
// qualifier (hot, size, bulk quantity, discount, order, etc.) prevents a match.
export function resolveMenuPrice(input) {
  return resolveItem(input, false);
}

// A bare Messenger item ("nâu đá") is a request for information. It must
// never place an order or convert an actual order with quantities into a FAQ.
export function resolveMenuMention(input) {
  return resolveItem(input, true);
}

function resolveItem(input, bare) {
  if (typeof input !== "string" || input.length > 160) return null;
  const raw = input.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
  // These fruits collapse to the same ASCII name after accent folding.
  if (/(?:ép|ep) dừa|(?:ép|ep) dưa(?! (?:hấu|hau))|(?:dứa|dừa) (?:hấu|hau)/.test(raw) ||
      (raw.includes("dứa") && !/(?:ép|ep) dứa/.test(raw))) return null;
  let q = normalizeKeyword(raw)
    .replace(/[?!.]+$/, "").trim()
    .replace(/^(?:ban oi|quan oi|shop oi|hien oi|chao ban|chao quan|hi|hello),? /, "")
    .replace(/^da,? /, "")
    .replace(/^(?:cho )?(?:(?:minh|em|anh|chi|toi) )?(?:muon )?(?:hoi|xin hoi|hoi xin|xin biet)(?: la)?[,:]? /, "")
    .replace(/(?:,? (?:voi|vay|nhe|nha|a|ha|the|ban oi|ban|em oi|em|shop oi|shop|quan oi|quan|ad|ad oi)){1,3}$/, "")
    .replace(/\b(?:cf|cafe|caffe|ca fe|caphe|ca-phe)\b/g, "ca phe")
    .replace(/\b(?:so co la|so-co-la|chocolate)\b/g, "socola")
    .replace(/\bcacao\b/g, "ca cao");
  const prefix = /^(?:cho (?:minh|em|anh|chi|toi) )?(?:xin |bao )?gia (?:cua )?/;
  const suffix = / (?:co )?(?:gia )?(?:la )?(?:(?:bao )?(?:nhieu|nhiu)(?: tien| k)?|bao tien|may tien|may ?k|bn(?: tien|hiu|hieu|k| k)?|gia sao|gia the nao|gia nhu nao)$/;
  let serving;
  function stripServing() {
    const match = q.match(servingPattern);
    if (match && !serving) {
      serving = match[1] || match[2];
      q = q.replace(match[0], "");
    }
  }
  const hasPrefix = prefix.test(q);
  if (bare && (hasPrefix || suffix.test(q) || servingPattern.test(q) || q === "den")) return null;
  q = q.replace(prefix, "");
  stripServing();
  if (!bare && !hasPrefix && !suffix.test(q)) return null;
  q = q.replace(suffix, "");
  stripServing();
  let name = names.get(q);
  if (!name && q.startsWith("banh ")) {
    name = names.get(q.slice(5));
    if (!pastry.has(name)) return null;
  }
  if (!name) return null;
  if (serving && pastry.has(name) !== ["phan", "cai", "mieng"].includes(serving)) return null;
  return name;
}

// Match a standalone, final quote at the start of a complete approved reply.
// A name embedded in a longer product or an estimated range is not a quote.
export function menuQuote(product, answer) {
  const line = answer.normalize("NFC").toLowerCase().replace(/\s+/g, " ").replace(/^dạ,? /, "");
  const name = product.toLowerCase() + " ";
  if (!line.startsWith(name)) return null;
  const match = line.slice(name.length).match(/^(?:bên em )?(?:(?:có )?giá )?(?:là )?([1-9]\d{0,2}\.\d{3}) ?đ(?: một (ly|phần))?(.*)$/);
  if (!match) return null;
  const [, price, unit, rest] = match;
  if (unit && unit !== (pastry.has(product) ? "phần" : "ly")) return null;
  if (/^(?: ạ)?[.!]?$/.test(rest)) return price;
  if (product === "Bạc xỉu" && /^\. anh\/chị thích ít ngọt [^\d]+$/.test(rest)) return price;
  // The approved oat latte quote explicitly includes the milk surcharge.
  // The first amount is the total. Never add charges to a listed price.
  if (product === "Latte sữa yến mạch" &&
      /^, đã gồm \d{1,3}\.\d{3}đ đổi sữa\.(?: anh\/chị [^\d]+)?$/.test(rest)) return price;
  return null;
}

// Categories only select approved lines. No sale price comes from this table.
export function menuCategory(product) {
  if (pastry.has(product)) return "cake";
  if (product.startsWith("Trà ")) return "tea";
  if (/^Cà phê |^(?:Bạc xỉu|Espresso|Americano|Latte|Cappuccino|Mocha|Caramel macchiato)\b/.test(product))
    return "coffee";
  return "drink";
}
