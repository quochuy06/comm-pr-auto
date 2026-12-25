// Display helpers only. Keep filenames, IDs and locators intact in API requests.
const fileSeparators = /[\s_\p{Pd}]+/gu;
export function displayFileName(value: string): string {
  const name = value.trim().split(/[\\/]/).at(-1) ?? "";
  const title = name
    .replace(/\.[a-z][a-z0-9]{0,15}$/i, "")
    .replace(/^0\d{1,2}[_\p{Pd}]+/u, "")
    .replace(fileSeparators, " ")
    .trim()
    .replace(/(?:\.\d{6,}|(?<=\p{L})\d{6,})$/u, "")
    .replace(/(?: (?:\d+|\(\d+\)))+$/, "")
    .trim();
  return title
    ? title
        .replace(/^\p{Ll}/u, (letter) => letter.toLocaleUpperCase("vi-VN"))
        .replace(/(?<!\p{L})(?:faq|pr)(?!\p{L})/giu, (word) =>
          word.toUpperCase(),
        )
    : "Tài liệu";
}

// Also match the original filename if the user pastes it or searches by its date.
export function fileSearchKey(value: string): string {
  return searchKey(value).replace(fileSeparators, " ").trim();
}

export function sourceLocation(locator?: string): string {
  const position = locator?.match(/(?:#|^(?:đoạn|chunk)\s*)(\d+)$/i);
  return position ? `Đoạn ${position[1]}` : "";
}

export function searchKey(value: string): string {
  return value
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d");
}

const failures = new Map([
  [
    "Failed to fetch",
    "Không kết nối được với máy chủ. Hãy kiểm tra đường truyền.",
  ],
  ["LOCAL_TIMEOUT", "Dịch vụ AI phản hồi quá chậm. Hãy kiểm tra lại sau."],
  ["LOCAL_UNAVAILABLE", "Dịch vụ AI trên máy cá nhân chưa sẵn sàng."],
  [
    "VIDEO_SCRIPT_SOURCE_CHANGED",
    "Bài viết đã thay đổi. Hãy kiểm tra lại kịch bản.",
  ],
  ["EMBEDDING_UNAVAILABLE", "Chưa thể đồng bộ nguồn. Hãy kiểm tra kết nối AI."],
]);

// Service diagnostics can include internal addresses, storage paths or tracking IDs.
// Never apply this filter to an editable draft, a quote or a customer's message.
export function displayError(value: string): string {
  const text = value
    .replace(/\s*\(HTTP \d{3}(?:, mã(?: phụ)? \d+)*\)/gi, "")
    .replace(/\s*· HTTP \d{3}.*$/i, "")
    .replace(/\btrả HTTP \d{3}\b/gi, "không phản hồi đúng yêu cầu")
    .trim();
  const translated = failures.get(text);
  if (translated) return translated;
  if (
    !text ||
    /https?:\/\/|\b[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\b|\b\d{10,}(?:_\d+)?\b|\bHTTP \d+|\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b|\b(?:text|application|image|video)\/[\w.+-]+|^[A-Z0-9_.:-]+$/.test(
      text,
    )
  )
    return "Không thể hoàn tất thao tác. Hãy kiểm tra lại trạng thái trước khi tiếp tục.";
  return text;
}
