export const mainMetrics = {
  createdPosts: "Bài tạo trong kỳ",
  publishedPosts: "Bài đã đăng",
  comments: "Bình luận",
  alerts: "Cảnh báo",
};

export const sections = [
  [
    "Biên tập và bình luận",
    {
      rejectedPosts: "Bài mới bị từ chối",
      analyzedComments: "Đã phân tích",
      negativeComments: "Tiêu cực hoặc nghiêm trọng",
      negativeRate: "Tỷ lệ tiêu cực",
    },
  ],
  [
    "Bình luận PR",
    {
      prTotal: "Yêu cầu PR",
      prSent: "Đã gửi",
      prFailed: "Thất bại",
      prUncertain: "Chưa rõ kết quả",
    },
  ],
  [
    "Video từ bài viết",
    {
      videoJobs: "Yêu cầu tạo",
      videoReady: "Đã tạo thành công",
      videoSchedules: "Lịch trong kỳ",
      videoPublished: "Đã xác minh đăng",
    },
  ],
  [
    "Tư vấn qua bình luận",
    {
      replyTotal: "Yêu cầu tư vấn",
      replySent: "Đã gửi",
      replyFailed: "Thất bại",
      replyUncertain: "Chưa rõ kết quả",
      replyRate: "Tỷ lệ gửi",
    },
  ],
  [
    "Dữ liệu giả lập",
    {
      simulatorCreatedPosts: "Bài tạo trong kỳ",
      simulatorRejectedPosts: "Bài mới bị từ chối",
      simulatorAlerts: "Cảnh báo trên bài giả lập",
      simulatorPublishedPosts: "Bài đã đăng giả lập",
      simulatorComments: "Bình luận",
      simulatorAnalyzedComments: "Đã phân tích",
      simulatorNegativeComments: "Tiêu cực hoặc nghiêm trọng",
      simulatorNegativeRate: "Tỷ lệ tiêu cực",
    },
  ],
] as const;

export function campaignActivity(metrics: Record<string, number | null>) {
  const active = [],
    other = [];
  for (const section of sections) {
    const keys = Object.keys(section[1]).filter((key) =>
      Object.hasOwn(metrics, key),
    );
    if (!keys.length) continue;
    if (keys.some((key) => (metrics[key] ?? 0) > 0)) active.push(section);
    else other.push(section);
  }
  // Missing counts are not zero. A rate may be undefined when its sample is empty.
  const quiet =
    Object.keys(mainMetrics).every((key) => metrics[key] === 0) &&
    Object.entries(metrics).every(
      ([key, value]) => value === 0 || (value === null && key.endsWith("Rate")),
    );
  return { active, other, quiet };
}

const metricNames = new Map(
  [mainMetrics, ...sections.map(([, labels]) => labels)].flatMap((labels) =>
    Object.entries(labels),
  ),
);

export type Period = { from: string; to: string };
const dayFormat = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
} as const;
const day = new Intl.DateTimeFormat("vi-VN", dayFormat);
const stamp = new Intl.DateTimeFormat("vi-VN", {
  ...dayFormat,
  hour: "2-digit",
  minute: "2-digit",
});
export function formatTime(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? stamp.format(time) : "Chưa rõ thời điểm";
}

// The API end is exclusive. Only show inclusive dates for whole local days.
export function periodText({ from, to }: Period, exact = false) {
  const start = Date.parse(from),
    end = Date.parse(to);
  const midnight = (time: number) => (time + 7 * 3600000) % 86400000 === 0;
  if (!exact && start < end && midnight(start) && midnight(end)) {
    const first = day.format(start),
      last = day.format(end - 1);
    return first === last ? first : first + " – " + last;
  }
  return formatTime(from) + " đến trước " + formatTime(to);
}

const terms = new Map(
  Object.entries({
    publishedAt: "thời điểm đăng",
    capturedAt: "thời điểm ghi nhận",
    reactions: "lượt bày tỏ cảm xúc",
    reach: "lượt tiếp cận",
    impressions: "lượt hiển thị",
    shares: "lượt chia sẻ",
    views: "lượt xem",
    FACEBOOK: "Facebook",
    SIMULATOR: "giả lập",
    simulator: "giả lập",
    Page: "trang",
    API: "dịch vụ kết nối",
    CTA: "lời kêu gọi hành động",
    null: "chưa có số liệu",
    undefined: "chưa có số liệu",
  }),
);

// Some old AI notes repeat the UTC dates of a report as if they were local.
// Match both boundaries before substituting the actual reporting period.
function utcAliases(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return [];
  const iso = new Date(time).toISOString();
  const date = iso.slice(0, 10);
  const parts = date.split("-").reverse();
  return [iso, date, parts.join("-"), parts.join("/")];
}
export function reportText(text: string, period?: Period) {
  if (period) {
    const starts = utcAliases(period.from);
    const ends = utcAliases(period.to);
    text = text.replace(
      /((?:trong kỳ|kỳ báo cáo|dữ liệu chiến dịch) từ )([\d./T:Z-]+) đến ([\d./T:Z-]*[\dZ])(?![\w:/-]|\s+\d+:)/iu,
      (original, prefix, from, to) => {
        const index = starts.indexOf(from);
        if (index < 0 || ends[index] !== to) return original;
        const label = periodText(period);
        return prefix + label.replace(" – ", " đến ");
      },
    );
  }
  return text
    .replace(/\s*\(có tiền tố simulator\)/gi, "")
    .replace(/(\p{L}) +\(([A-Za-z]+)\)/gu, (whole, last, key) =>
      metricNames.has(key) || key === "publishedAt" || key === "capturedAt"
        ? last
        : whole,
    )
    .replace(/\blà null hoặc không có dữ liệu/g, "chưa có số liệu")
    .replace(
      /là null do chưa (đủ |có )dữ liệu/g,
      "chưa tính được do chưa $1dữ liệu",
    )
    .replace(/là null\b/g, "chưa có số liệu")
    .replace(/\b[A-Za-z]+\b/g, (key) => {
      const name = metricNames.get(key);
      if (!name) return terms.get(key) ?? key;
      return (
        (key.startsWith("simulator") ? "giả lập · " : "") +
        name.toLocaleLowerCase("vi-VN").replace(/\bpr\b/gu, "PR")
      );
    });
}
