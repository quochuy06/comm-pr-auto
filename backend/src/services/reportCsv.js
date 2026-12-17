export function csvRows(rows) {
  const quote = value => '"' + String(value ?? "").replace(/^[\s]*[=+@\-]/, "'$&").replaceAll('"', '""') + '"';
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
}

export function specialtyReportCsv(report) {
  const result = report.result;
  const rows = [["Loại", report.kind], ["Page", result.pageId], ["Từ (bao gồm)", result.period.from],
    ["Đến (không bao gồm)", result.period.to], ["Múi giờ", "Asia/Ho_Chi_Minh"], ["Thu thập", result.capturedAt], ["Nguồn", result.source]];
  if (report.kind === "video-effectiveness") {
    const { generation: g, publication: p } = result;
    rows.push(["Tác vụ tạo video", g.total], ["Thành công", g.succeeded], ["Thất bại", g.failed],
      ["Đang xử lý", g.pending], ["Giả lập (loại khỏi tổng)", g.simulated],
      ["Thời gian trung bình (giây)", g.averageSeconds, "Số mẫu", g.samples],
      ["Chi phí xác nhận (USD)", g.confirmedUsd, "Số biên nhận", g.billed]);
    for (const [code, count] of Object.entries(g.errors).sort()) rows.push(["Lỗi tạo video", code, count]);
    rows.push(["Lịch Facebook", p.total], ["Video nhập ngoài đã đăng", p.importedPublished]);
    for (const [status, count] of Object.entries(p.counts).sort()) rows.push(["Trạng thái lịch", status, count]);
    rows.push(["Lần ghi nhận mới nhất", p.latestSnapshotAt], ["Bài có số liệu", p.samples],
      ["Chỉ số tích lũy", "Giá trị", "Số mẫu", "Số bài đã xác minh"]);
    for (const [key, metric] of Object.entries(p.metrics).sort())
      rows.push([key, metric.value, metric.samples, p.counts.PUBLISHED]);
    for (const definition of result.definitions) rows.push(["Định nghĩa", definition]);
  } else if (report.kind === "knowledge-gaps") {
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
