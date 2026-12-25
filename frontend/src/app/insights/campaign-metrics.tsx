import styles from "./reports.module.css";

const mainMetrics = {
  createdPosts: "Bài tạo trong kỳ",
  publishedPosts: "Bài đã đăng",
  comments: "Bình luận",
  alerts: "Cảnh báo",
};

const sections = [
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

const metricNames = new Map(
  [mainMetrics, ...sections.map(([, labels]) => labels)].flatMap((labels) =>
    Object.entries(labels),
  ),
);

// Some older summaries quote field names from the report data.
export function reportText(text: string) {
  return text.replace(/\b[A-Za-z]+\b/g, (key) => {
    const name = metricNames.get(key);
    if (!name) return key;
    return (
      (key.startsWith("simulator") ? "giả lập · " : "") +
      name.toLocaleLowerCase("vi-VN")
    );
  });
}

export function CampaignMetrics({
  metrics,
}: {
  metrics: Record<string, number | null>;
}) {
  const separated = Object.hasOwn(metrics, "simulatorComments");
  function group(labels: Record<string, string>) {
    const rows = Object.entries(labels).filter(([key]) =>
      Object.hasOwn(metrics, key),
    );
    if (!rows.length) return null;
    return (
      <div className="report-metrics">
        {rows.map(([key, label]) => {
          const value = metrics[key];
          const fraction =
            key === "replyRate"
              ? [metrics.replySent, metrics.replyTotal]
              : key === "simulatorNegativeRate"
                ? [
                    metrics.simulatorNegativeComments,
                    metrics.simulatorAnalyzedComments,
                  ]
                : key === "negativeRate"
                  ? [metrics.negativeComments, metrics.analyzedComments]
                  : null;
          return (
            <div key={key} className="report-value">
              <small>{label}</small>
              <strong>
                {value == null
                  ? "Chưa đủ dữ liệu"
                  : fraction
                    ? value.toLocaleString("vi-VN") + "%"
                    : value.toLocaleString("vi-VN")}
              </strong>
              {fraction &&
                value != null &&
                fraction.every((n) => n != null) && (
                  <small>{fraction.join("/")} trong mẫu</small>
                )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className={styles.metrics}>
      <h3>
        {separated
          ? "Biên tập và Facebook"
          : "Báo cáo cũ · Có thể gộp nhiều trang và dữ liệu giả lập"}
      </h3>
      {group(mainMetrics)}
      {sections.map(([title, labels]) => {
        const values = group(labels);
        return (
          values && (
            <details key={title}>
              <summary>{title}</summary>
              {values}
            </details>
          )
        );
      })}
      <details>
        <summary>Cách tính và phạm vi số liệu</summary>
        <p>
          Tính theo giờ Việt Nam, từ đầu kỳ đến trước mốc kết thúc. Mỗi chỉ số
          phản ánh trạng thái lúc ghi nhận.
        </p>
        {separated && (
          <>
            <p>
              Bài mới và cảnh báo gồm bài chưa có lịch hoặc có lịch của trang.
              Bài đã đăng cần có xác nhận từ Facebook trong kỳ. Bình luận đã xóa
              và dữ liệu giả lập được loại khỏi số liệu Facebook.
            </p>
            <p>
              PR tính theo ngày tạo yêu cầu. Video tính theo ngày tạo và ngày
              hẹn đăng riêng, chỉ lấy video từ bài của chiến dịch. Tư vấn tính
              theo bình luận nhận trong kỳ, loại bình luận đã xóa và tin nhắn
              Messenger.
            </p>
          </>
        )}
        <p>
          Tỷ lệ tiêu cực tính trên bình luận đã phân tích cùng nguồn. Tỷ lệ gửi
          tính trên tổng yêu cầu tư vấn. Chỉ số thiếu dữ liệu được để trống khi
          tải xuống.
        </p>
      </details>
    </div>
  );
}
