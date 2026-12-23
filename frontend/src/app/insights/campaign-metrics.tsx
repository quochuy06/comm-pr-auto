const legacy = [
  ["Báo cáo cũ · Có thể gộp nhiều Page và dữ liệu giả lập", {
    createdPosts: "Bài tạo trong kỳ", publishedPosts: "Bài đã đăng",
    rejectedPosts: "Bài tạo trong kỳ bị từ chối", alerts: "Cảnh báo",
    comments: "Bình luận", analyzedComments: "Đã phân tích",
    negativeComments: "Tiêu cực hoặc nghiêm trọng", negativeRate: "Tỷ lệ tiêu cực",
  }],
] as const;

const bySource = [
  ["Hoạt động biên tập · Bài chưa có lịch và bài của Page", {
    createdPosts: "Bài tạo trong kỳ", rejectedPosts: "Bài tạo trong kỳ bị từ chối", alerts: "Cảnh báo nội bộ",
  }],
  ["Facebook · Page tại thời điểm chụp", {
    publishedPosts: "Bài đã đăng", comments: "Bình luận", analyzedComments: "Đã phân tích",
    negativeComments: "Tiêu cực hoặc nghiêm trọng", negativeRate: "Tỷ lệ tiêu cực",
  }],
  ["Dữ liệu giả lập", {
    simulatorCreatedPosts: "Bài tạo trong kỳ", simulatorRejectedPosts: "Bài tạo trong kỳ bị từ chối",
    simulatorAlerts: "Cảnh báo trên bài giả lập", simulatorPublishedPosts: "Bài đã đăng giả lập",
    simulatorComments: "Bình luận", simulatorAnalyzedComments: "Đã phân tích",
    simulatorNegativeComments: "Tiêu cực hoặc nghiêm trọng", simulatorNegativeRate: "Tỷ lệ tiêu cực",
  }],
] as const;

const sections = [
  ["Bình luận PR", {
    prTotal: "Yêu cầu PR", prSent: "Đã gửi", prFailed: "Thất bại", prUncertain: "Chưa rõ kết quả",
  }],
  ["Video từ bài viết", {
    videoJobs: "Yêu cầu tạo", videoReady: "Đã tạo thành công",
    videoSchedules: "Lịch trong kỳ", videoPublished: "Đã xác minh đăng",
  }],
  ["Tư vấn qua bình luận", {
    replyTotal: "Yêu cầu tư vấn", replySent: "Đã gửi", replyFailed: "Thất bại",
    replyUncertain: "Chưa rõ kết quả", replyRate: "Tỷ lệ gửi",
  }],
] as const;

export function CampaignMetrics({ metrics }: { metrics: Record<string, number | null> }) {
  const sourceSections = Object.hasOwn(metrics, "simulatorComments") ? bySource : legacy;
  return [...sourceSections, ...sections].map(([title, labels]) => {
    const rows = Object.entries(labels).filter(([key]) => Object.hasOwn(metrics, key));
    if (!rows.length) return null;
    return <section key={title} className="mt">
      <h4>{title}</h4>
      <div className="report-metrics">
        {rows.map(([key, label]) => {
          const value = metrics[key];
          const fraction = key === "replyRate" ? [metrics.replySent, metrics.replyTotal]
            : key === "simulatorNegativeRate" ? [metrics.simulatorNegativeComments, metrics.simulatorAnalyzedComments]
            : key === "negativeRate" ? [metrics.negativeComments, metrics.analyzedComments] : null;
          return <div key={key} className="report-value">
            <small>{label}</small>
            <strong className="block">{value == null ? "Chưa đủ dữ liệu"
              : fraction ? `${value}% (${fraction.join("/")})` : value}</strong>
          </div>;
        })}
      </div>
    </section>;
  });
}
