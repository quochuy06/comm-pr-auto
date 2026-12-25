import { useState } from "react";
import { formatActivity } from "@/lib/activity";
import { displayError } from "@/lib/presentation";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
} from "lucide-react";
import Link from "next/link";
import type { Dashboard, Post } from "@/lib/types";
import { useResource } from "@/lib/api";
import { Badge, Empty, Notice } from "@/components/ui";

const series = [
  { key: "total", title: "Đã phân tích", color: "#2860e6" },
  { key: "negative", title: "Tiêu cực / nghiêm trọng", color: "#078671" },
] as const;

function Trend({ days }: { days: Dashboard["trend"] }) {
  const ceiling = Math.max(
    4,
    Math.ceil(Math.max(...days.map((d) => d.total)) / 4) * 4,
  );
  const width = 560,
    height = 180;
  const step = width / days.length;
  return (
    <figure className="trend">
      <figcaption className="row wrap compact muted">
        {series.map((s) => (
          <span key={s.key}>
            <span className="series-key" style={{ background: s.color }} />
            {s.title}
          </span>
        ))}
      </figcaption>
      <svg viewBox="-4 -8 568 196" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((tick) => (
          <line
            key={tick}
            x1="0"
            x2={width}
            y1={(tick * height) / 4}
            y2={(tick * height) / 4}
            stroke="#dce3ef"
            strokeDasharray="4 4"
          />
        ))}
        {series.map(({ key, color }) => {
          const points = days.map((day, i) => ({
            x: step * (i + 0.5),
            y: height * (1 - day[key] / ceiling),
          }));
          const path = points
            .map(({ x, y }, i) => {
              const mid = x - step / 2;
              return i
                ? `C${mid},${points[i - 1].y} ${mid},${y} ${x},${y}`
                : `M${x},${y}`;
            })
            .join(" ");
          return (
            <g key={key}>
              <defs>
                <linearGradient id={key} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor={color} stopOpacity=".2" />
                  <stop offset="1" stopColor={color} stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d={`${path} V${height} H${step / 2} Z`}
                fill={`url(#${key})`}
              />
              <path d={path} stroke={color} strokeWidth="3" fill="none" />
              {points.map(({ x, y }, i) => (
                <circle
                  key={days[i].date}
                  cx={x}
                  cy={y}
                  r={key === "total" ? 5 : 3.5}
                  fill={color}
                  stroke="white"
                  strokeWidth="1.5"
                />
              ))}
            </g>
          );
        })}
      </svg>
      <div className="trend-values">
        {days.map((d) => (
          <div key={d.date}>
            <small>{d.date.slice(5).split("-").reverse().join("/")}</small>
            <div className="trend-counts">
              <b>{d.total}</b>
              <span aria-hidden="true">/</span>
              <span>{d.negative}</span>
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function Activity({ data }: { data: Dashboard }) {
  return (
    <section className="card">
      <div className="row between wrap">
        <h2>Hoạt động bình luận</h2>
        <small className="muted">7 ngày qua</small>
      </div>
      {data.trend.some((d) => d.total > 0) ? (
        <Trend days={data.trend} />
      ) : (
        <div className="mt">
          <Empty>Chưa có bình luận được phân tích trong 7 ngày qua.</Empty>
        </div>
      )}
      {data.sentiments.length > 0 && (
        <div className="row wrap mt">
          <small className="muted">Tất cả thời gian</small>
          {data.sentiments.map((s) => (
            <span key={s.sentiment}>
              <Badge value={s.sentiment} /> {s._count._all}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

type Schedule = {
  id: string;
  scheduledAt: string;
  status: string;
  post: Pick<Post, "topic" | "headline">;
};
const scheduleTime = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});

export function UpcomingSchedules() {
  const { data, loading, error } = useResource<Schedule[]>(
    "/schedules?target=FACEBOOK",
    60000,
  );
  const upcoming = data
    ?.filter((item) => item.status === "PENDING")
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
    .slice(0, 3);
  return (
    <section className="card upcoming">
      <div className="row between wrap">
        <h2>Bài chờ đăng</h2>
        <Link href="/planning" className="text-action">
          <CalendarDays size={18} />
          Xem lịch
        </Link>
      </div>
      <Notice error={error} />
      {loading && <p className="muted">Đang tải lịch…</p>}
      {!error && upcoming?.length === 0 && (
        <p className="muted">Chưa có bài chờ đăng lên Facebook.</p>
      )}
      {upcoming?.map((item) => (
        <div key={item.id} className="workflow-item row wrap between">
          <div className="row schedule-title">
            <span className="task-icon">
              <FileText size={19} />
            </span>
            <div>
              <strong>{item.post.headline || item.post.topic}</strong>
              <time className="block muted compact" dateTime={item.scheduledAt}>
                {scheduleTime.format(new Date(item.scheduledAt))} · Facebook
              </time>
            </div>
          </div>
        </div>
      ))}
    </section>
  );
}

const jobsByKind = new Map<string, [string, string]>([
  ["content", ["Soạn bài viết", "/studio"]],
  ["community", ["Phân tích bình luận", "/approval"]],
  ["crisis", ["Soạn thông cáo", "/alerts"]],
  ["planning", ["Lập kế hoạch", "/planning"]],
  ["repurpose", ["Chuyển thể bài viết", "/insights"]],
  ["report", ["Báo cáo chiến dịch", "/insights"]],
  ["reply-effectiveness", ["Báo cáo phản hồi", "/insights"]],
  ["knowledge-gaps", ["Báo cáo tri thức", "/insights"]],
  ["video-effectiveness", ["Báo cáo video", "/insights"]],
  ["video.script", ["Soạn kịch bản", "/studio/video"]],
  ["video.generate", ["Tạo video", "/studio/video"]],
  ["video.import", ["Nhập video", "/studio/video"]],
  ["knowledge.ingest", ["Đọc tài liệu", "/knowledge/documents"]],
  ["knowledge.normalize", ["Chuẩn hóa tài liệu", "/knowledge"]],
  ["knowledge.embed", ["Đồng bộ tài liệu", "/knowledge/documents#embeddings"]],
  ["knowledge.answer", ["Tra cứu tri thức", "/knowledge/documents"]],
]);

export function ProcessingJobs({ jobs }: { jobs: Dashboard["jobs"] }) {
  const relevant = jobs.filter(
    (job) =>
      ["QUEUED", "RUNNING", "FAILED", "PARTIAL"].includes(job.status) &&
      jobsByKind.has(job.kind),
  );
  if (!relevant.length) return null;
  return (
    <details className="card processing">
      <summary>
        Tiến trình gần đây ({relevant.length})
        {relevant.some((job) => ["FAILED", "PARTIAL"].includes(job.status)) && (
          <span className="badge warn">Có lỗi cần xem</span>
        )}
      </summary>
      {relevant.map((job) => {
        const [name, href] = jobsByKind.get(job.kind)!;
        return (
          <Link href={href} className="row workflow-item between" key={job.id}>
            <div>
              <strong>{name}</strong>
              <small className="muted block">
                {scheduleTime.format(new Date(job.createdAt))}
                {job.error && ` · ${displayError(job.error)}`}
              </small>
            </div>
            <Badge value={job.status} />
            <ChevronRight size={16} aria-hidden />
          </Link>
        );
      })}
    </details>
  );
}

const PAGE_SIZE = 5;

export function ActivityLog({ audits }: { audits: Dashboard["audits"] }) {
  const [index, setIndex] = useState(0);
  const pages = Math.ceil(audits.length / PAGE_SIZE);
  const page = Math.min(index, Math.max(0, pages - 1));
  const current = audits.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <section className="card activity-log" aria-labelledby="log-heading">
      <div className="row between wrap">
        <h2 id="log-heading">Nhật ký hoạt động</h2>
        {pages > 1 && (
          <div className="row">
            <button
              type="button"
              className="icon-button"
              aria-label="Hoạt động mới hơn"
              disabled={!page}
              onClick={() => setIndex(page - 1)}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <small className="muted" aria-live="polite">
              Trang {page + 1}/{pages}
            </small>
            <button
              type="button"
              className="icon-button"
              aria-label="Hoạt động cũ hơn"
              disabled={page === pages - 1}
              onClick={() => setIndex(page + 1)}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {!current.length && <p className="muted mt">Chưa ghi nhận hoạt động.</p>}
      <ol>
        {current.map((audit) => {
          const { title, actor, detail } = formatActivity(audit);
          return (
            <li key={audit.id} className="workflow-item">
              <div className="row wrap between">
                <strong>{title}</strong>
                <time className="row compact muted" dateTime={audit.createdAt}>
                  <Clock3 size={14} aria-hidden />{" "}
                  {scheduleTime.format(new Date(audit.createdAt))}
                </time>
              </div>
              <small className="muted">
                {[actor, detail].filter(Boolean).join(" · ")}
              </small>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
