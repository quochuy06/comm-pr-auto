export function csvRows(rows) {
  const quote = value => '"' + String(value ?? "").replace(/^[\s]*[=+@\-]/, "'$&").replaceAll('"', '""') + '"';
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
}

export function specialtyReportCsv(report) {
  const result = report.result;
  const rows = [["Loại", report.kind], ["Page", result.pageId], ["Từ (bao gồm)", result.period.from],
    ["Đến (không bao gồm)", result.period.to], ["Múi giờ", "Asia/Ho_Chi_Minh"], ["Thu thập", result.capturedAt], ["Nguồn", result.source]];
  if (report.kind === "knowledge-gaps") {
    rows.push(["Kênh", "Luật", "Kết quả", "Số lượng", "Mẫu số", "Tỷ lệ (%)"]);
    for (const row of result.groups) rows.push([row.channel, row.ruleId, row.reason, row.count, row.share.denominator, row.share.percent]);
    for (const suggestion of result.suggestions) rows.push(["FAQ nháp", suggestion.channel, suggestion.reason, suggestion.count, suggestion.question]);
    rows.push(["Định nghĩa", result.definitions]);
  } else {
    rows.push(["Kênh", "Chế độ", "Đã nhận", "Đã gửi", "Tỷ lệ gửi (%)", "Mẫu số gửi", "Tỷ lệ lỗi (%)", "Tỷ lệ chuyển người (%)", "Thời gian TB (giây)", "Mẫu thời gian", "Tự động trong số đã gửi (%)", "Qua duyệt trong số đã gửi (%)", "Chưa rõ kết quả", "Chờ duyệt", "Đang xếp hàng", "Thất bại"]);
    const add = (channel, mode, row) => rows.push([channel, mode, row.received, row.sent, row.deliveryRate.percent, row.deliveryRate.denominator,
      row.failureRate.percent, row.handoverRate.percent, row.responseTime.averageSeconds, row.responseTime.sampleCount, row.automaticShareOfSent.percent, row.reviewedShareOfSent.percent,
      row.counts.UNCERTAIN, row.counts.PENDING_REVIEW, row.counts.QUEUED, row.counts.FAILED]);
    add("ALL", "ALL", result.overall);
    for (const row of result.channels) {
      add(row.channel, "ALL", row);
      for (const mode of row.modes) add(row.channel, mode.mode, mode);
    }
    for (const [name, definition] of Object.entries(result.definitions)) rows.push([name, definition]);
  }
  return csvRows(rows);
}
