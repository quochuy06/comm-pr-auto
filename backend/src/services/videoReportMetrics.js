// Pure functions are also embedded in BAO-WF06. Only anonymous rows reach n8n.
export function validateVideoSnapshot(input) {
  const { pageId, period, capturedAt, jobs, schedules } = input ?? {};
  const from = Date.parse(period?.from), to = Date.parse(period?.to);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (typeof pageId !== "string" || !pageId || pageId.length > 128 ||
      !(from < to && to <= Date.parse(capturedAt) && to - from <= 366 * 86400000) ||
      ![jobs, schedules].every(rows => Array.isArray(rows) && rows.length <= 500))
    throw new Error("Invalid video report snapshot");
  for (const row of jobs) {
    if (!["SUCCEEDED", "FAILED", "PENDING", "MOCK"].includes(row.status) ||
        !(row.elapsedMs === null || (row.status === "SUCCEEDED" && count(row.elapsedMs))) ||
        !(row.usdMicros === null || (row.status !== "MOCK" && count(row.usdMicros))) ||
        !(row.status === "FAILED" ? ["SUBMIT_FAILED", "PROVIDER_TIMEOUT", "PROVIDER_FAILED",
          "PROVIDER_NO_JOB", "MP4_INVALID", "OTHER"].includes(row.error) : row.error === null))
      throw new Error("Invalid video job");
  }
  for (const row of schedules) {
    if (!["PUBLISHED", "FAILED", "UNCERTAIN", "CANCELLED", "PENDING"].includes(row.status) ||
        typeof row.imported !== "boolean") throw new Error("Invalid video schedule");
    if (row.snapshot === null) continue;
    const at = Date.parse(row.snapshot?.capturedAt);
    if (row.status !== "PUBLISHED" || !(at >= from && at < to) ||
        !["views", "reactions", "comments", "shares"].every(k => row.snapshot[k] === null || count(row.snapshot[k])))
      throw new Error("Invalid publication snapshot");
  }
}

export function generationMetrics(jobs) {
  const real = jobs.filter(j => j.status !== "MOCK");
  const succeeded = real.filter(j => j.status === "SUCCEEDED").length;
  const errors = {};
  let failed = 0, elapsed = 0, samples = 0, usdMicros = 0, billed = 0;
  for (const row of real) {
    if (row.error) {
      errors[row.error] = (errors[row.error] ?? 0) + 1;
      failed++;
    }
    if (row.elapsedMs !== null) { elapsed += row.elapsedMs; samples++; }
    if (row.usdMicros !== null) { usdMicros += row.usdMicros; billed++; }
  }
  if (![elapsed, usdMicros].every(Number.isSafeInteger)) throw new Error("Video report overflow");
  return { total: real.length, simulated: jobs.length - real.length, succeeded, failed,
    pending: real.length - succeeded - failed, errors,
    averageSeconds: samples ? Math.round(elapsed / samples) / 1000 : null, samples,
    confirmedUsd: billed ? usdMicros / 1000000 : null, billed };
}

export function publicationMetrics(schedules) {
  const counts = { PUBLISHED: 0, FAILED: 0, UNCERTAIN: 0, PENDING: 0, CANCELLED: 0 };
  const snapshots = [];
  let importedPublished = 0;
  for (const row of schedules) {
    counts[row.status]++;
    if (row.status === "PUBLISHED" && row.imported) importedPublished++;
    if (row.snapshot) snapshots.push(row.snapshot);
  }
  const metrics = {};
  for (const key of ["views", "reactions", "comments", "shares"]) {
    const known = snapshots.map(s => s[key]).filter(n => n !== null);
    const sum = known.reduce((a, b) => a + b, 0);
    if (!Number.isSafeInteger(sum)) throw new Error("Facebook metric overflow");
    metrics[key] = { value: known.length ? sum : null, samples: known.length };
  }
  return { total: schedules.length, counts, importedPublished, metrics, samples: snapshots.length,
    latestSnapshotAt: snapshots.map(s => s.capturedAt).sort().at(-1) ?? null };
}

export function videoReport({ pageId, period, capturedAt }, generation, publication) {
  return { pageId, period, capturedAt, generation, publication,
    source: "Video Studio · Lịch đăng Reels · FacebookMetricSnapshot",
    definitions: [
      "Tác vụ theo ngày tạo, lịch theo giờ hẹn đăng. Trạng thái tại lúc lập báo cáo. Tách riêng tác vụ giả lập và video nhập ngoài.",
      "Thời gian tính từ lúc tạo tác vụ đến khi hoàn tất thành công, gồm thời gian chờ. Chi phí chỉ cộng các khoản USD có biên nhận.",
      "Mỗi bài đã xác minh dùng số liệu Facebook tích lũy mới nhất trong kỳ sau khi xác minh. Mẫu thiếu để trống, không suy ra mức tăng trong kỳ.",
    ] };
}
