import Link from "next/link";
import { Notice } from "@/components/ui";
import { useResource } from "@/lib/api";

const categories = {
  CRISIS_REVIEW: { title: "Thông cáo chờ duyệt", href: "/alerts" },
  CRISIS_OPEN: { title: "Cảnh báo khủng hoảng chưa đóng", href: "/alerts" },
  REPLY_OVERDUE: { title: "Phản hồi đã chuyển cấp vì quá hạn", href: "/replies" },
  REPLY_PENDING: { title: "Phản hồi chờ xử lý", href: "/replies" },
  POST_PENDING: { title: "Bài viết chờ duyệt", href: "/approval" },
  KNOWLEDGE_PENDING: { title: "Phiên bản tri thức chờ duyệt", href: "/knowledge" },
};
const priorities = {
  URGENT: { label: "Khẩn cấp", className: "badge danger" },
  HIGH: { label: "Ưu tiên cao", className: "badge warn" },
  NORMAL: { label: "Chờ xử lý", className: "badge" },
};
const digestTime = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});

type WorkDigest = {
  capturedAt: string;
  groups: { key: keyof typeof categories; priority: keyof typeof priorities; count: number }[];
};

export default function WorkDigestCard() {
  const { data, loading, error } = useResource<WorkDigest>("/dashboard/work-digest", 60_000);
  return (
    <section className="card" aria-labelledby="work-digest-title">
      <div className="row between wrap">
        <h2 id="work-digest-title">Bản tin công việc</h2>
        {data && <time className="muted compact" dateTime={data.capturedAt}>Cập nhật {digestTime.format(new Date(data.capturedAt))}</time>}
      </div>
      <Notice error={error} />
      {loading && <p className="muted">Đang tải bản tin…</p>}
      {!loading && !error && !data && <p className="muted">Chưa có bản tin.</p>}
      {data && !data.groups.length && <p className="muted">Không có mục nào cần xử lý tại thời điểm cập nhật.</p>}
      {data?.groups.map(({ key, priority, count }) => {
        const category = categories[key];
        const level = priorities[priority];
        return (
          <div key={key} className="workflow-item row between wrap">
            <div className="row wrap">
              <span className={level.className}>{level.label}</span>
              <strong>{category.title}</strong>
              <span>{count}</span>
            </div>
            <Link className="btn secondary small" href={category.href} aria-label={`Mở hàng đợi: ${category.title}`}>
              Mở hàng đợi
            </Link>
          </div>
        );
      })}
    </section>
  );
}
