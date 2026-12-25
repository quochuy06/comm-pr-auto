import {
  BookOpen,
  ShieldAlert,
  MessagesSquare,
  ListChecks,
  ChevronRight,
} from "lucide-react";
import Link from "next/link";
import { Notice } from "@/components/ui";
import { useResource } from "@/lib/api";

const categories = {
  CRISIS_REVIEW: {
    title: "Thông cáo chờ duyệt",
    href: "/alerts",
    icon: ShieldAlert,
  },
  CRISIS_OPEN: {
    title: "Cảnh báo khủng hoảng chưa đóng",
    href: "/alerts",
    icon: ShieldAlert,
  },
  REPLY_OVERDUE: {
    title: "Phản hồi đã chuyển cấp vì quá hạn",
    href: "/replies",
    icon: MessagesSquare,
  },
  REPLY_PENDING: {
    title: "Phản hồi chờ xử lý",
    href: "/replies",
    icon: MessagesSquare,
  },
  POST_PENDING: {
    title: "Bài viết chờ duyệt",
    href: "/approval",
    icon: ListChecks,
  },
  KNOWLEDGE_PENDING: {
    title: "Phiên bản tri thức chờ duyệt",
    href: "/knowledge",
    icon: BookOpen,
  },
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
  groups: {
    key: keyof typeof categories;
    priority: keyof typeof priorities;
    count: number;
  }[];
};

export default function WorkDigestCard({ pending }: { pending: number }) {
  const { data, loading, error } = useResource<WorkDigest>(
    "/dashboard/work-digest",
    60_000,
  );
  return (
    <section className="card digest" aria-labelledby="work-digest-title">
      <div className="row between wrap">
        <h2 id="work-digest-title">Cần xử lý</h2>
        {data && (
          <span className="badge">
            {data.groups.reduce((sum, g) => sum + g.count, 0)}
          </span>
        )}
      </div>
      <div className="hint">
        {data && (
          <time className="muted compact" dateTime={data.capturedAt}>
            Cập nhật {digestTime.format(new Date(data.capturedAt))}
          </time>
        )}
      </div>
      <Notice error={error} />
      {loading && <p className="muted">Đang tải bản tin…</p>}
      {!loading && !error && !data && <p className="muted">Chưa có bản tin.</p>}
      {data && !data.groups.length && (
        <p className="muted">
          Không có mục nào cần xử lý tại thời điểm cập nhật.
        </p>
      )}
      {data?.groups.map(({ key, priority, count }) => {
        const category = categories[key];
        const level = priorities[priority];
        const Icon = category.icon;
        return (
          <Link key={key} className="row workflow-item" href={category.href}>
            <span className={level.className}>
              <Icon size={20} />
            </span>
            <div>
              <strong>
                {count} · {category.title}
              </strong>
              <small className="muted block">{level.label}</small>
            </div>
            <ChevronRight size={18} className="muted" />
          </Link>
        );
      })}
      {pending > 0 &&
        !data?.groups.some(({ key }) => key === "POST_PENDING") && (
          <Link href="/approval" className="text-action">
            Hiện có {pending} bài viết chờ duyệt <ChevronRight size={16} />
          </Link>
        )}
    </section>
  );
}
