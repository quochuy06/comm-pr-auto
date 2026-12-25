import { normalizeKeyword } from "./keywordRules.js";

// These are requests for advice, never permission to place an order. The
// complete question must match, including the money and category qualifiers.
const categories = new Map([
  ["do uong", "drink"], ["thuc uong", "drink"], ["nuoc", "drink"], ["nuoc uong", "drink"],
  ["banh", "cake"], ["banh ngot", "cake"], ["tra", "tea"],
  ["ca phe", "coffee"], ["cafe", "coffee"], ["cf", "coffee"],
]);
const categoryPattern = /\b(?:(?:loai|mon) )?(do uong|thuc uong|nuoc uong|nuoc|banh ngot|banh|tra|ca phe|cafe|cf)\b/;
const money = /(?:^| )(?:(\d{1,3}) ?(?:k|nghin|ngan)|([1-9]\d{0,2}[.,]?\d{3})(?: ?(?:vnd|d|dong|₫))?)(?=$|[ ,])/;
const qualifier = /(?:^| )(duoi|nho hon|it hon|<|khong qua|khong vuot qua|toi da|<=) #/;

function budget(q, category) {
  const amount = money.exec(q);
  if (!amount) return null;
  const limit = amount[1] ? Number(amount[1]) * 1000 : Number(amount[2].replace(/[.,]/, ""));
  if (!limit) return null;

  // '#' is internal. A second amount, a quantity or an unknown condition
  // is left in the request and cannot match either form below.
  const text = q.replace(money, " #").trim().replace(/#, /, "# ");
  const bound = qualifier.exec(text)?.[1];
  const exclusive = ["duoi", "nho hon", "it hon", "<"].includes(bound);
  const intent = { kind: "budget", category, limit, exclusive };
  if (/^(?:(?:con|the|vay) # (?:thi )?sao|# thi sao)$/.test(text)) return intent;

  const question = (bound ? text.replace(bound + " #", "#") : text)
    .replace(/^(.+) voi (?:(?:gia|ngan sach|muc gia) )?#$/, "# $1")
    .replace(/# do lai$/, "# tro xuong");
  if (question.startsWith("# ") || question.includes(" # ")) {
    const [prefix, request] = question.split("#");
    // "Với giá tiền 50000vnđ thì tôi có thể mua những đồ uống nào?"
    if (/^(?:(?:(?:minh|toi|em|anh|chi) )?(?:chi )?co |voi )?(?:(?:gia(?: tien)?|so tien|ngan sach|muc gia) )?(?:(?:la|khoang|tam) )?$/.test(prefix)) {
      const choice = request.trim().replace(/^(?:thi )?(?:(?:minh|toi|em|anh|chi) )?(?:co the |nen |co )?/, "")
        .replace(/^(?:mua|uong|chon|thu|goi) /, "").replace(/^duoc /, "").replace(/^(?:nhung|cac) /, "");
      if (/^(?:mon (?:gi|nao)|gi)(?: (?:duoc|ngon))?$/.test(choice)) return intent;
    }
  }
  // "Bánh nào 25k?" asks for an exact price. Leave that to the existing FAQ.
  if (!bound && !question.endsWith("# tro xuong")) return null;
  const topic = question.replace(/ (?:co )?(?:gia )?#(?: tro xuong)?$/, "");
  if (/^(?:co |goi y (?:cho minh )?)?(?:nhung |cac )?mon(?: (?:nao|gi))?$/.test(topic)) return intent;
  return null;
}

export function cafeIntent(text) {
  if (typeof text !== "string" || !text || text.length > 180 || text.includes("#")) return null;
  let q = normalizeKeyword(text).replace(/[?!.]+$/, "").trim()
    .replace(/\bdc\b/g, "duoc")
    .replace(/^(?:quan oi|shop oi|ban oi|hien oi|chao ban|chao quan|hi|hello|da),? /, "")
    .replace(/^(?:cho )?(?:(?:toi|minh|em|anh|chi) )?(?:muon )?(?:hoi|xin hoi)(?: la)?[,:]? /, "")
    .replace(/(?:,? (?:voi|nha|nhe|a|vay|the|shop|ban|ban oi|em oi|ha)){1,3}$/, "")
    .replace(/ (?:duoc khong|khong|ko|khong nhi|nhi)$/, "")
    .replace(/^(?:o day|tai day|o quan(?: minh)?|quan minh|ben minh|quan)[, ]+/, "")
    .replace(/ (?:o day|tai day|o quan(?: minh)?|cua quan(?: minh)?|ben minh|quan(?: minh)?)$/, "")
    .replace(/\s*(<=|<)\s*/g, " $1 ").trim();
  const group = categoryPattern.exec(q);
  const category = group ? categories.get(group[1]) : /\buong\b/.test(q) ? "drink" : "all";
  if (group) q = q.replace(categoryPattern, "mon");
  if (/\d/.test(q)) return budget(q, category);

  // A customer may answer a previous recommendation with a preference.
  // Only accept the whole category. A named item or an order needs its own route.
  if (group && (q === "mon" || /^(?:(?:minh|toi|em|anh|chi) )?thich mon(?: hon)?$/.test(q) ||
      /^(?:(?:con|the|vay) mon (?:thi )?sao|mon thi sao)$/.test(q)))
    return { kind: "suggest", category };

  const topic = q.replace(/^co /, "");
  const popular = topic.replace(/\b(?:best ?sellers?|ban chay(?: nhat)?|duoc (?:khach )?(?:yeu thich|ua chuong|goi nhieu|chon nhieu)(?: nhat)?)\b/, "!");
  if (popular !== topic &&
      /^(?:(?:mon )?(?:nao|gi) )?(?:la )?(?:mon )?!(?: cua quan(?: minh)?)?(?: (?:la )?(?:mon )?(?:nao|gi))?$/.test(popular))
    return { kind: "popular", category };
  if (/^mon (?:nao |gi )?(?:co )?(?:gia )?(?:re|thap) nhat$/.test(topic))
    return { kind: "cheapest", category };
  const suggestion = topic.replace(/^(?:cho (?:minh|em|toi) )?(?:xin )?(?=goi y |tu van |recommend )/, "");
  if (/^(?:(?:minh|em|toi) )?(?:nen )?(?:uong|thu) (?:mon )?(?:gi|nao)$/.test(topic) ||
      /^(?:gi ngon|mon (?:gi|nao) (?:ngon|nen thu|dang thu|dac sac)|mon ngon nao)$/.test(topic) ||
      /^(?:ban )?(?:goi y|tu van|recommend)(?: (?:giup|cho))?(?: (?:minh|em|toi))? (?:vai |mot vai |cac )?mon(?: (?:gi|nao|ngon))?(?: cho (?:minh|em|toi))?$/.test(suggestion))
    return { kind: "suggest", category };
  return null;
}
