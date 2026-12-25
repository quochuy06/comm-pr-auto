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
import { PageTitle, Notice, Empty } from "@/components/ui";
import { useAuth } from "@/components/shell";
import {
  Activity,
  UpcomingSchedules,
  ActivityLog,
  ProcessingJobs,
} from "./dashboard-panels";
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
            <ProcessingJobs jobs={data.jobs} />
            <div className="dashboard-top">
              <ActivityLog audits={data.audits} />
              <UpcomingSchedules />
            </div>
          </div>
        )
      )}
    </>
  );
}
