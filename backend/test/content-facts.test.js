import test from "node:test";
import assert from "node:assert/strict";
import { checkPostFacts, factReview } from "../src/services/contentFacts.js";

const ref = { id: "version-1", version: 1, documentId: "doc", chunkId: "c-1" };
const post = content => ({ headline: "Thông báo", content });
const faq = answer => ({ ...ref, kind: "FAQ", answer, text: "Giảm 50%?\n" + answer });
const hours = "Hiên mở cửa từ 7h đến 21h mỗi ngày.";
const price = "Trà đào giá 35.000 đồng.";
const rows = [faq(hours), { ...ref, chunkId: "c-2", kind: "UPLOAD", text: price, ordinal: 1 }];

test("HOANG-AI05 ties separate claims to complete FAQ answers and approved upload paragraphs", () => {
  const checked = checkPostFacts(post(hours.normalize("NFD") + " " + price.toLowerCase()), rows);
  assert.equal(checked.status, "SUPPORTED");
  assert.deepEqual(checked.statements.map(s => s.source), [ref, { ...ref, chunkId: "c-2" }]);
  const mixed = checkPostFacts({ headline: "Tặng vé gửi xe!", content: hours + " Trà đào giá 35 đồng." }, rows);
  assert.equal(mixed.status, "REVIEW_REQUIRED");
  assert.deepEqual(mixed.statements.map(s => s.status), ["UNSUPPORTED", "SUPPORTED", "UNSUPPORTED"]);
  assert.equal(mixed.statements[0].field, "headline");
  assert.equal(mixed.statements[2].claim, "Trà đào giá 35 đồng.");
});

test("HOANG-AI05 rejects FAQ questions, omitted qualifiers, false negations and partial chunks", () => {
  const qualified = "Giảm 50%. Chỉ áp dụng ngày thứ Ba.";
  const evidence = [faq(qualified), faq("Giữ xe không miễn phí."), faq("Trà đào giá 35.000 đồng khi mua hai ly."),
    { ...ref, kind: "UPLOAD", text: "Tặng bánh.", ordinal: 2 }];
  for (const claim of ["Giảm 50%?", "Giảm 50%.", "Giữ xe miễn phí.", price, "Tặng bánh."]) {
    const result = checkPostFacts(post(claim), evidence);
    assert.equal(result.status, "REVIEW_REQUIRED", claim);
    assert.equal(result.statements[0].source, null);
  }
  assert.equal(checkPostFacts(post(qualified), evidence).status, "SUPPORTED");
  assert.equal(checkPostFacts(post(qualified), [{ ...faq(qualified), text: "Khác." }]).status, "REVIEW_REQUIRED");
});

test("HOANG-AI05 cannot upgrade a rejected review or silently ignore overflow", () => {
  const review = { grounded: false, reason: "Cần duyệt." };
  assert.equal(factReview(review, post(hours), rows).grounded, false);
  const long = post((hours + " ").repeat(40) + "Giảm 50%.");
  const result = factReview({ grounded: true, reason: "Đạt." }, long, rows);
  assert.equal(result.grounded, false);
  assert.equal(result.facts.truncated, true);
  assert.match(result.reason, /kiểm tra toàn văn/);
  assert.equal(result.facts.statements.length, 40);
});
