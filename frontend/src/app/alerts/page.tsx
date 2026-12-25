"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ShieldAlert } from "lucide-react";
import styles from "../approval/review.module.css";
import { useResource, send, errorMessage } from "@/lib/api";
import type { Alert, Job } from "@/lib/types";
import {
  PageTitle,
  Notice,
  Badge,
  Empty,
  dateTime,
  label,
} from "@/components/ui";
import { activityDetail } from "@/lib/activity";
import { useAuth } from "@/components/shell";
function AlertCard({
  alert: a,
  jobs,
  draft,
  onDraft,
  refresh,
}: {
  alert: Alert;
  jobs: Job[];
  draft?: string;
  onDraft: (text: string) => void;
  refresh: () => void;
}) {
  const user = useAuth();
  const canReview = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const job = jobs.find((j) => j.entityId === a.id);
  const trigger =
    a.trigger === "HIGH_RISK"
      ? "Rủi ro cao"
      : activityDetail(a.trigger) || "Cần xác minh phản ánh";
  const processing = job && ["QUEUED", "RUNNING"].includes(job.status);
  async function act(action: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      await send(
        `/alerts/${a.id}/${action}`,
        action === "retry" ? "POST" : "PATCH",
        body,
      );
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className={styles.alertGrid}>
      <section className="card">
        <div className="row between wrap">
          <div>
            <h2>{a.post?.topic}</h2>
            <small className="muted">{dateTime(a.createdAt)}</small>
          </div>
          <Badge value={a.status} />
        </div>
        <Notice error={error} />
        <p className="notice error row mt">
          <ShieldAlert size={18} aria-hidden="true" />
          {trigger}
        </p>
        {job && (processing || job.error || job.status === "FAILED") && (
          <div className="row wrap mb">
            <span>Soạn thông cáo</span>
            <Badge value={job.status} />
            <Notice error={job.error ?? ""} />
          </div>
        )}
        <h3>Bằng chứng kích hoạt · {a.evidence.length}</h3>
        <p className="hint mb">
          Các phản ánh bên dưới chưa được coi là sự thật đã xác minh.
        </p>
        {a.evidence.map((c) => (
          <blockquote className={styles.quote} key={c.id}>
            <p className="prose-content">{c.text}</p>
            <Badge value={c.sentiment} />
          </blockquote>
        ))}
        {a.summary && (
          <div className={styles.summary}>
            <h3>Tóm tắt AI</h3>
            <p>{a.summary}</p>
          </div>
        )}
        {a.analysisMeta && (
          <div className="mt">
            <h3>Cần xác minh trước khi phát ngôn</h3>
            <ol>
              {a.analysisMeta.verificationSteps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            <p className="hint">
              Bản nháp dẫn chiếu {a.analysisMeta.evidenceIds.length} phản ánh
              trong danh sách bằng chứng.
            </p>
          </div>
        )}
        {a.actions?.length ? (
          <>
            <h3>Hành động đề xuất</h3>
            <ol className="list-decimal pl-5">
              {a.actions.map((action, i) => (
                <li key={i}>{action}</li>
              ))}
            </ol>
          </>
        ) : null}
        <Link className="btn secondary mt" href="/replies">
          Xem phản hồi <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </section>
      <section className="card">
        <h2>Thông cáo phản hồi</h2>
        {a.statement ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act("approve", {
                statement: new FormData(e.currentTarget).get("statement"),
              });
            }}
          >
            <label htmlFor={`statement-${a.id}`} className="hint mb">
              Kiểm tra dữ kiện và hiệu đính trước khi duyệt nội bộ.
            </label>
            <textarea
              id={`statement-${a.id}`}
              name="statement"
              value={draft ?? a.statement}
              onChange={(event) => onDraft(event.target.value)}
              rows={8}
              maxLength={12000}
              required
              disabled={!canReview || busy || a.status !== "PENDING_APPROVAL"}
            />
            <p className="hint mt">
              Kiểm tra AI ·{" "}
              {activityDetail(a.reviewReason) || "Chưa có nhận xét"}
            </p>
            {a.status === "PENDING_APPROVAL" && canReview && (
              <div className="row wrap mt">
                <button className="btn" disabled={busy}>
                  Duyệt thông cáo nội bộ
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={() => void act("reject")}
                >
                  Từ chối
                </button>
              </div>
            )}
          </form>
        ) : (
          <Empty>Chưa có bản nháp thông cáo.</Empty>
        )}
        {canReview && (
          <div className="row wrap mt">
            {["OPEN", "PENDING_APPROVAL", "REJECTED"].includes(a.status) && (
              <button
                className="btn secondary"
                disabled={busy || !!processing}
                onClick={() => void act("retry")}
              >
                Soạn lại thông cáo
              </button>
            )}
            {a.status !== "RESOLVED" && (
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => void act("resolve")}
              >
                Đánh dấu đã xử lý
              </button>
            )}
          </div>
        )}
        <p className="hint mt">
          Thông cáo khủng hoảng luôn cần người duyệt. AI không được tự đăng.
        </p>
      </section>
    </article>
  );
}
export default function AlertsPage() {
  const { data, error, loading, refresh } = useResource<Alert[]>(
    "/alerts",
    5000,
  );
  const jobs = useResource<Job[]>("/jobs", 5000);
  const [showResolved, setShowResolved] = useState(false);
  const [selected, setSelected] = useState("");
  const [drafts, setDrafts] = useState<
    Record<
      string,
      { statement: Alert["statement"]; status: string; text: string }
    >
  >({});
  const alerts =
    data?.filter((a) => showResolved || a.status !== "RESOLVED") || [];
  const current = alerts.find((a) => a.id === selected) ?? alerts[0];
  if (current && current.id !== selected) setSelected(current.id);
  const draft = current && drafts[current.id];
  return (
    <>
      <PageTitle
        title="Cảnh báo rủi ro"
        description="Xác minh bằng chứng trước khi duyệt thông cáo phản hồi."
      >
        <label className="check-row btn secondary">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
          />
          Hiển thị cả cảnh báo đã xử lý
        </label>
      </PageTitle>
      <Notice error={error || jobs.error} />
      <div className="stack">
        {alerts.length > 1 && (
          <div className="card">
            <label htmlFor="alert-choice">
              Chọn cảnh báo ({alerts.length})
            </label>
            <select
              id="alert-choice"
              value={current.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {alerts.map((alert) => (
                <option key={alert.id} value={alert.id}>
                  {dateTime(alert.createdAt)} · {label(alert.status)} ·{" "}
                  {(alert.post?.topic || "Phản ánh").slice(0, 45)}
                </option>
              ))}
            </select>
          </div>
        )}
        {current ? (
          <AlertCard
            key={current.id + current.status}
            alert={current}
            draft={
              draft &&
              draft.status === current.status &&
              draft.statement === current.statement
                ? draft.text
                : undefined
            }
            onDraft={(text) =>
              setDrafts((prev) => ({
                ...prev,
                [current.id]: {
                  statement: current.statement,
                  status: current.status,
                  text,
                },
              }))
            }
            jobs={jobs.data || []}
            refresh={() => {
              refresh();
              jobs.refresh();
            }}
          />
        ) : (
          <Empty>
            {loading ? "Đang tải cảnh báo…" : "Chưa có cảnh báo cần xử lý."}
          </Empty>
        )}
      </div>
    </>
  );
}
