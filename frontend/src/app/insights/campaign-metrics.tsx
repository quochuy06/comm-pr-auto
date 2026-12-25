import styles from "./reports.module.css";

import { campaignActivity, mainMetrics } from "./report-text";

export function CampaignMetrics({
  metrics,
}: {
  metrics: Record<string, number | null>;
}) {
  const separated = Object.hasOwn(metrics, "simulatorComments");
  const { active, other, quiet } = campaignActivity(metrics);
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
      {!separated && (
        <p className="hint">
          Báo cáo cũ có thể gộp nhiều trang và dữ liệu giả lập.
        </p>
      )}
      {quiet ? (
        <p>Không ghi nhận hoạt động trong kỳ này.</p>
      ) : (
        <>
          {separated && <h3>Biên tập và Facebook</h3>}
          {group(mainMetrics)}
        </>
      )}
      {active.map(([title, labels]) => (
        <details key={title}>
          <summary>{title}</summary>
          {group(labels)}
        </details>
      ))}
      {(quiet || other.length > 0) && (
        <details>
          <summary>
            {quiet ? "Xem số liệu chi tiết" : "Các chỉ số khác"}
          </summary>
          {quiet && group(mainMetrics)}
          {other.map(([title, labels]) => (
            <section key={title}>
              <h4>{title}</h4>
              {group(labels)}
            </section>
          ))}
        </details>
      )}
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
