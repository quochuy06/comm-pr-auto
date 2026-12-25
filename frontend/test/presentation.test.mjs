import test from "node:test";
import assert from "node:assert/strict";
import {
  displayFileName,
  fileSearchKey,
  displayError,
  searchKey,
  sourceLocation,
} from "../src/lib/presentation.ts";

test("hide file extensions without discarding dates or dots in the name", () => {
  for (const ext of ["txt", "DOCX", "pdf", "jpg", "mp4", "xlsx", "webp"]) {
    assert.equal(displayFileName("Tháng 12.2026." + ext), "Tháng 12.2026");
  }
  assert.equal(displayFileName("Menu 1.5"), "Menu 1.5");
  assert.equal(displayFileName("Lịch mở cửa"), "Lịch mở cửa");
  assert.equal(displayFileName("C:\\fakepath\\Gợi ý.pdf"), "Gợi ý");
});

test("readable document names omit separators, order prefixes and numeric suffixes", () => {
  const original = "Hiên-Cà-Phê-menu-và-dịch-vụ-20261224.txt";
  assert.equal(displayFileName(original), "Hiên Cà Phê menu và dịch vụ");
  assert.equal(
    displayFileName("01-tri-thức-thương-hiệu.txt"),
    "Tri thức thương hiệu",
  );
  assert.equal(
    displayFileName("Giờ_mở—cửa--2026-12-24 (2).DOCX"),
    "Giờ mở cửa",
  );
  assert.equal(
    displayFileName("02-faq-chiến-dịch-pr.txt"),
    "FAQ chiến dịch PR",
  );
  assert.equal(displayFileName("Menu20261224.pdf"), "Menu");
  assert.equal(displayFileName("Bảng-giá-123.docx"), "Bảng giá");
  assert.equal(
    displayFileName("Menu-24h-chi-nhánh-2A.pdf"),
    "Menu 24h chi nhánh 2A",
  );
  assert.equal(
    displayFileName("Kế hoạch 2026 mùa đông.pdf"),
    "Kế hoạch 2026 mùa đông",
  );
  for (const query of [
    "hien ca phe",
    "menu-va-dich-vu",
    "20261224",
    original,
  ]) {
    assert.ok(fileSearchKey(original).includes(fileSearchKey(query)));
  }
});

test("show a human location without leaking filenames or workflow IDs", () => {
  assert.equal(sourceLocation("upload:Thông tin.txt#12"), "Đoạn 12");
  assert.equal(sourceLocation("workflow:abc#4"), "Đoạn 4");
  assert.equal(sourceLocation("internal_id"), "");
  assert.equal(searchKey("  Đồ uống  "), "do uong");
});

test("service errors preserve actionable text and omit raw diagnostics", () => {
  const message = "Tệp phải có nội dung và có dung lượng tối đa 5 MB.";
  assert.equal(displayError(message), message);
  for (const detail of [
    "LOCAL_TIMEOUT",
    "text/plain",
    "Lỗi 1234567890123_1234567890",
    "Máy chủ báo ERR_OTHER",
  ]) {
    assert.notEqual(displayError(detail), detail);
  }
});

test("omit HTTP and provider codes while retaining recovery guidance", () => {
  assert.equal(
    displayError("Kết nối lại Facebook. (HTTP 400, mã 190, mã phụ 23)"),
    "Kết nối lại Facebook.",
  );
  assert.equal(
    displayError("Kiểm tra lại kết nối. · HTTP 403 · Mã 10"),
    "Kiểm tra lại kết nối.",
  );
  assert.equal(
    displayError(
      "Dịch vụ ảnh đã hết hạn mức (HTTP 402). Hãy kiểm tra tài khoản.",
    ),
    "Dịch vụ ảnh đã hết hạn mức. Hãy kiểm tra tài khoản.",
  );
});
