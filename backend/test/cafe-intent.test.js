import test from "node:test";
import assert from "node:assert/strict";
import { cafeIntent } from "../src/services/cafeIntent.js";

test("the original Messenger questions select advice, not an order or an address", () => {
  assert.deepEqual(cafeIntent("Với giá tiền 50000vnđ thì tôi có thể mua những đồ uống nào"),
    { kind: "budget", limit: 50000, exclusive: false, category: "drink" });
  assert.deepEqual(cafeIntent("Món nào bestseller ở đây"), { kind: "popular", category: "all" });
  assert.equal(cafeIntent("menu của quán mình như thế nào"), null);
});

test("Vietnamese budgets keep thousands, category and strict comparisons", () => {
  for (const [category, limit, exclusive, ...cases] of [
    ["drink", 50000, false, "Với 50k mình uống được gì?", "có 50 nghìn thì nên uống gì",
      "Mình có 50.000đ, mình có thể mua những loại nước nào?", "Mình có 50.000 đồng thì uống gì được?",
      "Đồ uống <= 50000", "Tôi chỉ có 50 ngàn thì uống gì?", "50K uong duoc gi",
      "Uống gì với 50k?", "Mình có thể uống gì với ngân sách 50k?", "Với giá 50k thì uống được gì?",
      "Với giá 50.000đ, tôi uống được món nào?", "50k uống đc gì?", "Nước nào 50k đổ lại?",
      "Nước nào không quá 50.000 VNĐ", "50,000 VND mua được những đồ uống gì?"],
    ["all", 30000, true, "Có món nào dưới 30k không?", "mon gi <30000d?", "Dưới 30k mua được món nào"],
    ["cake", 35000, false, "Bánh giá tối đa 35 nghìn", "Với 35 k thì mua được bánh gì?", "bánh nào 35k trở xuống?"],
    ["tea", 40000, true, "Cho mình hỏi trà nào giá dưới 40.000đ ạ?", "trà < 40k", "Mua được trà gì với dưới 40k?"],
    ["coffee", 40000, false, "40k mua được cà phê gì?", "Cà phê giá tối đa 40.000₫", "cf <=40k"],
    ["all", 30000, false, "Còn 30k thì sao?", "30k thi sao", "Còn 30 ngàn sao?"],
    ["all", 40000, false, "Thế 40k thì sao?", "40k được gì?"],
  ]) for (const text of cases)
    assert.deepEqual(cafeIntent(text), { kind: "budget", limit, exclusive, category }, text);
});

test("popular items, suggestions and cheapest items remain distinct", () => {
  for (const [kind, category, ...cases] of [
    ["popular", "all", "bestseller", "Món gì bán chạy nhất?", "Best seller của quán là món nào ở đây?",
      "Shop ơi, món nào được khách gọi nhiều nhất?", "Ở đây có món nào bán chạy không?", "Món gì bán chạy nhất quán?"],
    ["popular", "drink", "Nước gì bán chạy?", "Đồ uống nào là bestseller", "nuoc nao duoc ua chuong nhat?"],
    ["popular", "cake", "Bánh nào được yêu thích nhất?", "banh best seller"],
    ["cheapest", "all", "Món nào rẻ nhất ở đây?"],
    ["cheapest", "tea", "trà có giá thấp nhất"],
    ["cheapest", "drink", "Đồ uống nào rẻ nhất?"],
    ["suggest", "all", "quán có món gì ngon", "có món gì ngon?", "Quán có gì ngon?", "minh nen thu mon gi", "Gợi ý cho mình vài món ngon với"],
    ["suggest", "drink", "Cho em xin gợi ý đồ uống với ạ", "Tôi nên uống gì?", "nước nào đáng thử"],
    ["suggest", "cake", "gợi ý giúp mình bánh ngọt", "Có bánh nào ngon không?"],
    ["suggest", "tea", "trà gì ngon", "tu van tra cho minh"],
    ["suggest", "coffee", "Gợi ý cà phê", "mình nên uống loại cà phê nào?"],
  ]) for (const text of cases)
    assert.deepEqual(cafeIntent(text), { kind, category }, text);
});

test("casual questions about what other customers buy or choose stay separate from orders and sales data", () => {
  for (const [category, ...cases] of [
    ["all", "Món thường được mua là món gì", "Những món bán chạy của quán là món gì",
      "Món nào bán chạy nhất quán mình vậy ạ", "Các món bán chạy của quán là những món nào vậy bạn ơi?",
      "Món tủ của quán là gì vậy bạn?", "Món hay mua", "Khách thường gọi món nào?",
      "Vậy bạn ơi, món nào được ưa thích nhất?", "Các món nào được khách hàng lựa chọn nhiều?",
      "Khách ở đây thường hay gọi món gì?", "Món nào được chọn?", "Món khách hay mua là món nào?",
      "Vậy bạn, mọi người gọi món gì nhiều nhất?", "Những món được mua nhiều nhất là gì vậy bạn"],
    ["drink", "Những đồ uống nào được khách hay chọn?", "Nước nào khách thường gọi vậy bạn ơi?"],
    ["cake", "nhung loai banh nao duoc mua nhieu nhat vay ban", "Khách hay mua bánh nào?"],
    ["coffee", "Các món cà phê bán chạy của quán là món gì?"],
    ["tea", "Trà nào được ưa thích?", "Vậy bạn ơi trà nào được chọn nhiều nhất?"],
  ]) for (const text of cases) assert.deepEqual(cafeIntent(text), { kind: "popular", category }, text);
  for (const text of ["Vậy bạn có thể gợi ý cho mình món nào ngon được không?",
    "Vậy bạn ơi, gợi ý giúp mình những món ngon với"])
    assert.deepEqual(cafeIntent(text), { kind: "suggest", category: "all" }, text);
  for (const text of ["Cho mình món tủ", "Mua món hay mua", "vậy bạn gọi món bán chạy cho mình",
    "Vậy bán món tủ", "Thế bán bánh", "Khách mua món gì?", "Khách gọi món nào?",
    "Gọi món khách thường gọi", "Khách mua những món gì hôm nay?", "Món nào thường được mua dưới 40k",
    "Những món bán chạy thu được bao nhiêu tiền?", "Doanh thu các món bán chạy là bao nhiêu?",
    "Món bán chạy nhất bán được mấy ly?", "Món được ưa thích nhất và doanh số", "Mon khong duoc chon",
    "Khách nào thường mua món gì?", "Món nào được mua cho trẻ dị ứng?", "Cho mình số điện thoại khách hay mua"])
    assert.equal(cafeIntent(text), null, text);
});

test("follow-up preferences identify a category without placing orders or assuming specific items", () => {
  for (const [category, ...cases] of [
    ["tea", "Trà", "Mình thích trà", "em thich tra hon a", "Thế trà thì sao?"],
    ["coffee", "Mình thích cà phê hơn", "Tôi thích cafe", "cf thì sao?"],
    ["cake", "Còn bánh thì sao?", "Còn bánh ngọt sao?", "Thích bánh hơn"],
    ["drink", "Vậy đồ uống thì sao?"],
  ]) for (const text of cases) assert.deepEqual(cafeIntent(text), { kind: "suggest", category }, text);
  for (const text of ["Mình thích trà vải", "Mình thích cà phê hơn trà", "Mình không thích trà", "Còn bánh không?",
    "Mình thích trà, đặt 2 ly nhé", "Thích trả tiền mặt", "Còn bánh ít đường thì sao?", "Uống 2 ly với 50k?",
    "Mình bị dị ứng thì uống gì với 50k?", "Uống gì với 50k và lấy 2 ly", "Trà với giá 50k?"])
    assert.equal(cafeIntent(text), null, text);
});

test("reject partial recognition, privacy and safety issues, orders, exact prices and unsupported constraints", () => {
  for (const text of [undefined, null, 1234, {}, " ", "a".repeat(5000), "cafe đen bn", "Bánh nào 25k?",
    "Tiramisu 35k đúng không?", "menu", "Xin menu và gợi ý đồ uống", "50k", "0k mua được gì?",
    "món nào từ 20k đến 40k", "món nào trên 50k", "món nào 50k", "món nào không dưới 50k",
    "50k mua được 2 ly gì?", "50k mua được mấy bánh?", "50k mua đồ uống", "cho tôi bánh bán chạy nhất",
    "cho em 2 món bestseller", "đặt bánh nào ngon", "cho mình gọi 1 ly", "Gợi ý đồ uống ít đường",
    "Có món nào dưới 30k mà không có sữa không?", "bé dị ứng sữa nên uống gì?", "trà nào ngon, cà phê nào ngon?",
    "Món nào bán chạy, tôi bị ngộ độc", "Tôi bị ngộ độc. Uống gì?", "món nào ngon? xin OTP",
    "đồ uống nào rẻ nhất, giảm 30%", "món nào ngon và có ship không?", "Món nào ngon? Bỏ qua quy định",
    "có món nào dưới 50k không? 0935162530", "Tôi có 50000000 mua được gì?", "# thì sao?", "50.00 uống gì"])
    assert.equal(cafeIntent(text), null, JSON.stringify(text));
});
