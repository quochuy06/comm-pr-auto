"use client";
import Link from "next/link";
import {
  FileText,
  FolderOpen,
  MessageSquare,
  ShieldAlert,
  Plus,
} from "lucide-react";
import { useResource } from "@/lib/api";
import type { Dashboard } from "@/lib/types";
import { PageTitle, Badge, Notice, dateTime, Empty } from "@/components/ui";
import { useAuth } from "@/components/shell";
import { Activity, UpcomingSchedules } from "./dashboard-panels";
import WorkDigestCard from "./work-digest";
export default function Home() {
  const { data, error, loading } = useResource<Dashboard>("/dashboard", 8000);
  const user = useAuth();
  return (
    <>
      <PageTitle
        title="Tổng quan truyền thông"
        description={new Intl.DateTimeFormat("vi-VN", {
          dateStyle: "full",
          timeZone: "Asia/Ho_Chi_Minh",
        }).format(new Date())}
      >
        {user?.role !== "REVIEWER" && (
          <Link className="btn" href="/studio">
            <Plus size={17} />
            Tạo bài viết
          </Link>
        )}
      </PageTitle>
      <Notice error={error} />
      {loading ? (
        <Empty>Đang tải dữ liệu…</Empty>
      ) : (
        data && (
          <div className="stack">
            <div className="grid stats">
              {[
                {
                  label: "Bài viết",
                  value: data.posts,
                  href: "/studio",
                  icon: FileText,
                },
                {
                  label: "Chiến dịch",
                  value: data.campaigns,
                  href: "/campaigns",
                  icon: FolderOpen,
                },
                {
                  label: "Bình luận",
                  value: data.comments,
                  href: "/replies",
                  icon: MessageSquare,
                },
                {
                  label: "Cảnh báo chưa đóng",
                  value: data.alerts,
                  href: "/alerts",
                  icon: ShieldAlert,
                },
              ].map(({ label, value, href, icon: Icon }) => (
                <Link href={href} key={label} className="card stat">
                  <span className="stat-label">
                    <Icon size={18} />
                    {label}
                  </span>
                  <strong>{value.toLocaleString("vi-VN")}</strong>
                </Link>
              ))}
            </div>
            <div className="dashboard-top">
              <Activity data={data} />
              <WorkDigestCard pending={data.pending} />
            </div>
            <UpcomingSchedules />
            <section className="card">
              <div className="row between mb">
                <h2>Yêu cầu xử lý gần đây</h2>
                <span className="muted compact">Tự cập nhật mỗi 8 giây</span>
              </div>
              {!data.jobs.length ? (
                <p className="muted">Chưa có yêu cầu xử lý.</p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Workflow</th>
                        <th>Trạng thái</th>
                        <th>Thời gian</th>
                        <th>Chi tiết</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.jobs.map((j) => (
                        <tr key={j.id}>
                          <td>
                            {{
                              content: "Nội dung PR",
                              community: "Bình luận",
                              crisis: "Khủng hoảng",
                            }[j.kind] || j.kind}
                          </td>
                          <td>
                            <Badge value={j.status} />
                          </td>
                          <td>{dateTime(j.createdAt)}</td>
                          <td>{j.error || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <div className="grid two">
              <section className="card">
                <h2>Nhóm nghiệp vụ</h2>
                {[
                  [
                    "01",
                    "Nội dung & hình ảnh",
                    "Soạn bài, tạo mô tả ảnh và kiểm tra độc lập.",
                  ],
                  [
                    "02",
                    "Cộng đồng & cảm xúc",
                    "Phân tích bình luận, đề xuất phản hồi phù hợp.",
                  ],
                  [
                    "03",
                    "Phản hồi khủng hoảng",
                    "Tổng hợp bằng chứng, soạn thông cáo chờ duyệt.",
                  ],
                ].map(([n, title, detail]) => (
                  <div key={n} className="workflow-item row">
                    <span className="user-avatar">{n}</span>
                    <div>
                      <strong>{title}</strong>
                      <small className="block muted">{detail}</small>
                    </div>
                  </div>
                ))}
              </section>
              <section className="card">
                <h2>Nhật ký quyết định</h2>
                {data.audits.length ? (
                  data.audits.map((a) => (
                    <div key={a.id} className="workflow-item">
                      <div className="row between wrap">
                        <strong className="compact">{a.action}</strong>
                        <small className="muted">{dateTime(a.createdAt)}</small>
                      </div>
                      <small>
                        {a.actor}
                        {a.detail ? ` · ${a.detail}` : ""}
                      </small>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    Các quyết định duyệt và thao tác sẽ xuất hiện tại đây.
                  </p>
                )}
              </section>
            </div>
          </div>
        )
      )}
    </>
  );
}
