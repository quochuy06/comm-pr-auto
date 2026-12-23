"use client";
import { useState } from "react";
import Link from "next/link";
import { useResource, send, errorMessage } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PageTitle, Notice, Badge, Empty } from "@/components/ui";
import type { Campaign, Post } from "@/lib/types";
import {
  Download,
  ChartNoAxesCombined,
  CopyPlus,
  MessagesSquare,
} from "lucide-react";
import { CampaignMetrics } from "./campaign-metrics";
import SpecialtyReports from "./specialty-reports";
type Artifact = {
  id: string;
  kind: string;
  status: string;
  campaign?: Campaign;
  job?: { error?: string; mode?: string };
  createdPosts?: Record<string, string>;
  input: {
    capturedAt?: string;
    tone?: string;
    groundedSources?: { id: string; version: number }[];
    period?: { from: string; to: string };
    metrics?: Record<string, number | null>;
    definitions?: string;
  };
  result?: {
    summary?: string;
    recommendations?: string[];
    review?: { reason: string };
    variants?: { platform: string; headline: string; content: string }[];
  };
};
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const vietnamTime = (value: FormDataEntryValue | null) =>
  new Date(String(value) + "+07:00").toISOString();
function ReportChart({ metrics }: { metrics: Artifact["input"]["metrics"] }) {
  const rate = metrics?.negativeRate;
  if (rate == null) return null;
  return (
    <div className="report-chart row wrap">
      <div
        className="report-ring"
        style={{ background: `conic-gradient(#d94b64 ${rate}%, #e1e9fb 0)` }}
      >
        <strong>{rate.toLocaleString("vi-VN")}%</strong>
      </div>
      <div>
        <h4>Facebook · Bình luận tiêu cực hoặc nghiêm trọng</h4>
        <span className="muted">
          {metrics?.negativeComments} trong {metrics?.analyzedComments} bình
          luận đã phân tích
        </span>
      </div>
    </div>
  );
}

export default function InsightsPage() {
  const user = useAuth(),
    editor = user?.role !== "REVIEWER",
    reviewer = user?.role !== "EDITOR";
  const campaigns = useResource<Campaign[]>("/campaigns");
  const posts = useResource<Post[]>("/posts");
  const variants = useResource<Artifact[]>("/artifacts?kind=repurpose", 5000);
  const reports = useResource<Artifact[]>("/artifacts?kind=report", 5000);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pendingPath, setPendingPath] = useState("");
  const busy = Boolean(pendingPath);
  async function action(path: string, method = "POST", body = {}) {
    setPendingPath(path);
    setError("");
    setMessage("");
    try {
      await send(path, method, body);
      variants.refresh();
      reports.refresh();
      setMessage(
        path.endsWith("/recover-report")
          ? "Đã tổng hợp từ số liệu đã lưu. Báo cáo đang chờ duyệt."
          : "Đã ghi nhận yêu cầu.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPendingPath("");
    }
  }
  function controls(a: Artifact) {
    const recoveryPath = `/artifacts/${a.id}/recover-report`;
    return (
      <div className="row wrap">
        {reviewer && a.status === "PENDING_APPROVAL" && (
          <>
            <button
              disabled={busy}
              className="btn small"
              onClick={() => action(`/artifacts/${a.id}/approve`, "PATCH")}
            >
              Duyệt kết quả
            </button>
            <button
              disabled={busy}
              className="btn secondary small"
              onClick={() => action(`/artifacts/${a.id}/reject`, "PATCH")}
            >
              Từ chối
            </button>
          </>
        )}
        {editor && a.status === "FAILED" && a.kind === "report" && (
          <button
            disabled={busy}
            aria-busy={pendingPath === recoveryPath}
            className="btn small"
            onClick={() => action(recoveryPath)}
          >
            {pendingPath === recoveryPath
              ? "Đang tổng hợp…"
              : "Tổng hợp lại từ số liệu đã lưu"}
          </button>
        )}
        {editor && a.status === "FAILED" && (
          <button
            disabled={busy}
            className="btn secondary small"
            onClick={() => action(`/artifacts/${a.id}/retry`)}
          >
            {a.kind === "report" ? "Thử lại bằng AI" : "Thử lại"}
          </button>
        )}
      </div>
    );
  }
  const [view, setView] = useState("campaigns");
  const sections = [
    { id: "campaigns", name: "Hiệu quả chiến dịch", icon: ChartNoAxesCombined },
    { id: "repurpose", name: "Chuyển thể bài viết", icon: CopyPlus },
    { id: "specialty", name: "Phản hồi & tri thức", icon: MessagesSquare },
  ];
  return (
    <>
      <PageTitle
        title="Chuyển thể & báo cáo"
        description="Tạo phiên bản cho từng nền tảng và xem báo cáo từ dữ liệu thực tế của chiến dịch."
      />
      <Notice
        error={
          error ||
          campaigns.error ||
          posts.error ||
          variants.error ||
          reports.error
        }
        message={message}
      />
      <div className="tabs" role="group" aria-label="Nội dung báo cáo">
        {sections.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            aria-pressed={view === id}
            aria-controls={id}
            className={view === id ? "active" : ""}
            onClick={() => setView(id)}
          >
            <Icon size={17} />
            {name}
          </button>
        ))}
      </div>
      <div
        id="campaigns"
        hidden={view !== "campaigns"}
        className={editor ? "report-layout" : "stack"}
      >
        {editor && (
          <section className="card">
            <h2>Báo cáo theo kỳ</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void action(
                  `/campaigns/${f.get("campaignId")}/report`,
                  "POST",
                  {
                    from: vietnamTime(f.get("from")),
                    to: vietnamTime(f.get("to")),
                  },
                );
              }}
            >
              <div className="field">
                <label htmlFor="report-campaign">Chiến dịch</label>
                <select name="campaignId" id="report-campaign" required>
                  <option value="">Chọn chiến dịch</option>
                  {campaigns.data?.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="report-from">Từ thời điểm (bao gồm)</label>
                <input
                  name="from"
                  id="report-from"
                  type="datetime-local"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="report-to">Đến thời điểm (không bao gồm)</label>
                <input
                  name="to"
                  id="report-to"
                  type="datetime-local"
                  required
                />
              </div>
              <p className="muted">
                Nhập giờ Việt Nam. Báo cáo tuần trước được tạo tự động vào thứ
                Hai lúc 08:00, cho chiến dịch có bài viết.
              </p>
              <button disabled={busy} className="btn">
                Tạo báo cáo
              </button>
            </form>
          </section>
        )}
        <section className="stack">
          <h2>Báo cáo chiến dịch</h2>
          {reports.loading && <p role="status">Đang tải…</p>}
          {!reports.loading && !reports.error && !reports.data?.length && (
            <Empty>Chưa có báo cáo.</Empty>
          )}
          {reports.data?.map((a) => (
            <article className="card" key={a.id}>
              <div className="row between wrap">
                <h3>{a.campaign?.name || "Báo cáo"}</h3>
                <Badge value={a.status} />
              </div>
              {a.input.period && (
                <p>
                  {dateTime(a.input.period.from)} →{" "}
                  {dateTime(a.input.period.to)}
                </p>
              )}
              {a.input.capturedAt && (
                <p className="muted">
                  Ghi nhận lúc {dateTime(a.input.capturedAt)} (giờ Việt Nam)
                </p>
              )}
              {a.input.metrics &&
                Object.hasOwn(a.input.metrics, "simulatorComments") && (
                  <ReportChart metrics={a.input.metrics} />
                )}
              <CampaignMetrics metrics={a.input.metrics ?? {}} />
              <details className="mt">
                <summary>Cách tính và phạm vi số liệu</summary>
                <p className="hint">{a.input.definitions}</p>
              </details>
              {a.job?.error && <p className="notice error">{a.job.error}</p>}
              <h4 className="mt">
                {a.job?.mode === "SNAPSHOT"
                  ? "Tổng hợp từ số liệu đã lưu · Không dùng AI"
                  : "Nhận xét AI — cần người duyệt kiểm tra"}
              </h4>
              <p className="prose-content">
                {a.result?.summary ||
                  (a.status === "FAILED"
                    ? editor
                      ? "Không tạo được nhận xét. Bạn có thể tổng hợp từ số liệu đã lưu mà không gọi AI hoặc tải CSV."
                      : "Không tạo được nhận xét. Số liệu vẫn có thể tải xuống."
                    : "Đang chờ nhận xét. Số liệu phía trên đã được lưu.")}
              </p>
              {a.result?.recommendations?.map((r, i) => (
                <p key={i}>
                  {i + 1}. {r}
                </p>
              ))}
              {controls(a)}
              <a
                className="btn secondary small mt"
                href={`/api/artifacts/${a.id}/csv`}
              >
                <Download size={16} /> Tải số liệu CSV
              </a>
            </article>
          ))}
        </section>
      </div>
      <div
        id="repurpose"
        hidden={view !== "repurpose"}
        className={editor ? "report-layout" : "stack"}
      >
        {editor && (
          <section className="card">
            <h2>Chuyển thể bài đã duyệt</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void action(`/posts/${f.get("postId")}/repurpose`);
              }}
            >
              <div className="field">
                <label htmlFor="repurpose-post">Bài gốc</label>
                <select name="postId" id="repurpose-post" required>
                  <option value="">Chọn bài</option>
                  {posts.data
                    ?.filter((p) =>
                      ["APPROVED", "PUBLISHED"].includes(p.status),
                    )
                    .map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.headline || p.topic}
                      </option>
                    ))}
                </select>
              </div>
              <p className="muted">
                Tạo ba bản Facebook, LinkedIn và X theo giọng thương hiệu và
                nguồn đã duyệt của bài gốc. Mỗi bản được duyệt trước khi tạo bài
                chờ kiểm tra ảnh và xuất bản.
              </p>
              <button disabled={busy} className="btn">
                Tạo phiên bản
              </button>
            </form>
          </section>
        )}
        <section className="stack">
          <h2>Phiên bản đa nền tảng</h2>
          {variants.loading && <p role="status">Đang tải…</p>}
          {!variants.loading && !variants.error && !variants.data?.length && (
            <Empty>Chưa có bản chuyển thể.</Empty>
          )}
          {variants.data?.map((a) => (
            <article className="card" key={a.id}>
              <div className="row between">
                <h3>{a.campaign?.name || "Chuyển thể bài viết"}</h3>
                <Badge value={a.status} />
              </div>
              {a.input.tone && (
                <p className="hint">
                  Giọng thương hiệu · {a.input.tone} ·{" "}
                  {a.input.groundedSources?.length
                    ? a.input.groundedSources.length +
                      " nguồn tri thức đã duyệt"
                    : "Chỉ dùng bài gốc"}
                </p>
              )}
              {a.job?.error && <p className="notice error">{a.job.error}</p>}
              {controls(a)}
              {a.result?.review && (
                <p className="muted">Kiểm tra: {a.result.review.reason}</p>
              )}
              {a.result?.variants?.map((v, i) => (
                <div className="comment" key={v.platform}>
                  <strong>
                    {v.platform} · {v.headline}
                  </strong>
                  <p className="prose-content">{v.content}</p>
                  {a.createdPosts?.[i] ? (
                    <Link className="btn secondary small" href="/approval">
                      Đã tạo — mở hàng đợi duyệt
                    </Link>
                  ) : (
                    editor &&
                    a.status === "APPROVED" && (
                      <button
                        className="btn secondary small"
                        disabled={busy}
                        onClick={() =>
                          action(`/artifacts/${a.id}/variants/${i}`)
                        }
                      >
                        Tạo bài chờ duyệt
                      </button>
                    )
                  )}
                </div>
              ))}
            </article>
          ))}
        </section>
      </div>
      <div id="specialty" hidden={view !== "specialty"}>
        <SpecialtyReports />
      </div>
    </>
  );
}
