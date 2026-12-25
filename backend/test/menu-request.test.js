import { test } from "node:test";
import assert from "node:assert/strict";
import { isMenuRequest } from "../src/services/menu.js";

test("requests for a menu can be conversational without silently losing other questions", () => {
  for (const text of ["menu của quán mình như thế nào", "Cho tôi xin menu của quán", "Xin menu",
    "Bạn ơi, cho mình hỏi menu bên em có những món gì vậy?", "Thuc don quan minh ra sao a",
    "Menu của quán có gì?", "Quán mình có những món nào?", "Bên mình có menu không?"])
    assert.equal(isMenuRequest(text), true, text);
  for (const text of ["cho xem menu và giờ mở cửa", "Menu có gì dưới 30k?", "cà phê trên menu giá sao?",
    "menu quán sai giá", "không cần menu", "Xin menu, tôi muốn khiếu nại", "trên menu có món nào hết?"])
    assert.equal(isMenuRequest(text), false, text);
});
