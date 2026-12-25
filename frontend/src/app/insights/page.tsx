"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Download,
  ChartNoAxesCombined,
  CopyPlus,
  MessagesSquare,
} from "lucide-react";
import { useResource, send, errorMessage } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PostPicker } from "@/components/post-picker";
import { PageTitle, Notice } from "@/components/ui";
import type { Campaign, Post } from "@/lib/types";
import { reportText } from "./report-text";
import { CampaignMetrics } from "./campaign-metrics";
import {
  CreateButton,
  ReportDates,
  ReportList,
  reportPeriod,
  type Period,
} from "./report-list";
import SpecialtyReports from "./specialty-reports";
import styles from "./reports.module.css";

type Artifact = {
  id: string;
  kind: string;
  status: string;
  campaign?: Campaign;
  job?: { error?: string; mode?: string };
  createdPosts?: Record<string, string>;
  input: {
    capturedAt?: string;
    campaign?: Campaign;
    source?: { headline?: string };
    tone?: string;
    groundedSources?: { id: string; version: number }[];
    period?: Period;
    metrics?: Record<string, number | null>;
  };
  result?: {
    summary?: string;
    recommendations?: string[];
    review?: { reason: string };
    variants?: { platform: string; headline: string; content: string }[];
  };
};

function CampaignFields({ initialQuery }: { initialQuery: string }) {
  const campaigns = useResource<Campaign[]>("/campaigns");
  const matches = campaigns.data?.filter((c) => c.name === initialQuery);
  const [selection, setSelection] = useState<string>();
  const campaignId = selection ?? (matches?.length === 1 ? matches[0].id : "");
  const selected = campaigns.data?.find((c) => c.id === campaignId);
  return (
    <>
      <Notice error={campaigns.error} />
      <div className="field">
        <label htmlFor="report-campaign">Chiến dịch</label>
        {!campaigns.loading && (
          <select
            name="campaignId"
            id="report-campaign"
            required
            value={campaignId}
            onChange={(event) => setSelection(event.target.value)}
          >
            <option value="">Chọn chiến dịch</option>
            {campaigns.data?.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name.length > 42
                  ? c.name.slice(0, 24) + "…" + c.name.slice(-14)
                  : c.name}
              </option>
            ))}
          </select>
        )}
        {selected && selected.name.length > 42 && (
          <p className="hint">{selected.name}</p>
        )}
        {campaigns.loading && <p role="status">Đang tải chiến dịch…</p>}
        {campaigns.data?.length === 0 && (
          <Link className="text-action" href="/campaigns">
            Tạo chiến dịch đầu tiên
          </Link>
        )}
      </div>
      <ReportDates prefix="report" />
    </>
  );
}

function RepurposeFields() {
  const posts = useResource<Post[]>("/posts");
  const [postId, setPostId] = useState("");
  const eligible =
    posts.data?.filter(
      (p) =>
        ["APPROVED", "PUBLISHED"].includes(p.status) && p.headline && p.content,
    ) ?? [];
  return (
    <>
      <Notice error={posts.error} />
      <PostPicker
        posts={eligible}
        value={postId}
        onChange={setPostId}
        label="Bài gốc"
        name="postId"
        id="repurpose-post"
        required
        disabled={posts.loading || !eligible.length}
      />
      {posts.loading ? (
        <p role="status">Đang tải bài viết…</p>
      ) : eligible.length ? (
        <p className="muted">
          Tạo bản cho Facebook, LinkedIn và X. Sau khi duyệt cả ba bản, bạn có
          thể tạo bài cho từng nền tảng.
        </p>
      ) : (
        !posts.error && (
          <p className="muted">Chưa có bài đã duyệt đủ tiêu đề và nội dung.</p>
        )
      )}
    </>
  );
}

function ReportNotes({ item }: { item: Artifact }) {
  const { input, result } = item;
  if (!result?.summary)
    return (
      <p>
        {item.status === "FAILED"
          ? "Chưa tạo được nhận xét. Bạn vẫn có thể tải số liệu đã lưu."
          : "Đang tổng hợp nhận xét…"}
      </p>
    );

  const title =
    item.job?.mode === "SNAPSHOT"
      ? "Tổng hợp từ số liệu đã lưu"
      : "Nhận xét của AI";
  const text = reportText(result.summary, input.period);
  const notes = (
    <>
      <p className="prose-content">{text}</p>
      {!!result.recommendations?.length && (
        <ol className={styles.recommendations}>
          {result.recommendations.map((r, i) => (
            <li key={i}>{reportText(r, input.period)}</li>
          ))}
        </ol>
      )}
    </>
  );
  if (text.length + (result.recommendations?.join(" ").length ?? 0) > 350)
    return (
      <details>
        <summary>
          {title}
          {!!result.recommendations?.length &&
            ` · ${result.recommendations.length} đề xuất`}
        </summary>
        {notes}
      </details>
    );
  return (
    <>
      <h3>{title}</h3>
      {notes}
    </>
  );
}

function ArtifactDetail({
  item,
  refresh,
}: {
  item: Artifact;
  refresh: () => void;
}) {
  const user = useAuth();
  const editor = user?.role === "EDITOR" || user?.role === "ADMIN";
  const reviewer = user?.role === "REVIEWER" || user?.role === "ADMIN";
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState("");
  const busy = Boolean(pending);
  const report = item.kind === "report";
  const { input, result } = item;
  const [index, setIndex] = useState(0);
  const variants = result?.variants ?? [];
  const variant = variants[index];

  async function action(route: string, method = "POST") {
    setPending(route);
    setError("");
    setMessage("");
    try {
      await send(`/artifacts/${item.id}/${route}`, method);
      refresh();
      setMessage(
        route === "recover-report"
          ? "Đã tổng hợp từ số liệu đã lưu. Báo cáo đang chờ duyệt."
          : "Đã ghi nhận yêu cầu.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending("");
    }
  }

  return (
    <>
      <Notice error={item.job?.error} />
      {report ? (
        <>
          <CampaignMetrics metrics={input.metrics ?? {}} />
          <ReportNotes item={item} />
        </>
      ) : (
        <>
          {variant && (
            <div className={styles.variant}>
              <div
                className={styles.platforms}
                role="group"
                aria-label="Nền tảng"
              >
                {variants.map(({ platform }, position) => (
                  <button
                    key={platform}
                    type="button"
                    aria-pressed={index === position}
                    disabled={busy}
                    onClick={() => {
                      setIndex(position);
                      setError("");
                      setMessage("");
                    }}
                  >
                    {platform}
                  </button>
                ))}
              </div>
              {variant.headline !== input.source?.headline && (
                <h3>{variant.headline}</h3>
              )}
              <p className="prose-content">{variant.content}</p>
              {item.createdPosts?.[index] ? (
                <Link className="btn secondary small" href="/approval">
                  Đã tạo · Mở hàng đợi duyệt
                </Link>
              ) : (
                editor &&
                item.status === "APPROVED" && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => action(`variants/${index}`)}
                  >
                    Tạo bài chờ duyệt
                  </button>
                )
              )}
            </div>
          )}
          {(item.campaign?.name || input.tone || result?.review?.reason) && (
            <details>
              <summary>Thông tin chuyển thể</summary>
              {item.campaign?.name && <p>Chiến dịch · {item.campaign.name}</p>}
              {input.tone && (
                <p>
                  Giọng thương hiệu · {input.tone} ·{" "}
                  {input.groundedSources?.length
                    ? input.groundedSources.length + " nguồn tri thức đã duyệt"
                    : "Chỉ dùng bài gốc"}
                </p>
              )}
              {result?.review?.reason && <p>{result.review.reason}</p>}
            </details>
          )}
        </>
      )}
      <Notice error={error} message={message} />
      {reviewer &&
        item.status === "PENDING_APPROVAL" &&
        variants.length > 1 && (
          <p className="hint">
            Quyết định duyệt hoặc từ chối áp dụng cho cả {variants.length} phiên
            bản.
          </p>
        )}
      <div className={styles.actions}>
        {reviewer && item.status === "PENDING_APPROVAL" && (
          <>
            <button
              disabled={busy}
              className="btn"
              onClick={() => action("approve", "PATCH")}
            >
              Duyệt kết quả
            </button>
            <button
              disabled={busy}
              className="btn secondary"
              onClick={() => action("reject", "PATCH")}
            >
              Từ chối
            </button>
          </>
        )}
        {editor && item.status === "FAILED" && (
          <>
            {report && (
              <button
                disabled={busy}
                aria-busy={pending === "recover-report"}
                className="btn"
                onClick={() => action("recover-report")}
              >
                {pending === "recover-report"
                  ? "Đang tổng hợp…"
                  : "Tổng hợp lại từ số liệu đã lưu"}
              </button>
            )}
            <button
              disabled={busy}
              className="btn secondary"
              onClick={() => action("retry")}
            >
              {report ? "Thử lại bằng AI" : "Thử lại"}
            </button>
          </>
        )}
        {report && (
          <a className="btn secondary" href={`/api/artifacts/${item.id}/csv`}>
            <Download size={16} aria-hidden />
            Tải số liệu CSV
          </a>
        )}
      </div>
    </>
  );
}

function Artifacts({
  report,
  initialQuery,
}: {
  report: boolean;
  initialQuery: string;
}) {
  const user = useAuth();
  const editor = user?.role === "EDITOR" || user?.role === "ADMIN";
  const resources = useResource<Artifact[]>(
    report ? "/artifacts?kind=report" : "/artifacts?kind=repurpose",
    5000,
  );
  const [message, setMessage] = useState("");
  return (
    <>
      <Notice message={message} />
      <ReportList
        title={report ? "Báo cáo chiến dịch" : "Phiên bản đa nền tảng"}
        empty={report ? "Chưa có báo cáo." : "Chưa có bản chuyển thể."}
        initialQuery={initialQuery}
        resources={resources}
        describe={(item) =>
          report
            ? item.campaign?.name ||
              item.input.campaign?.name ||
              "Báo cáo chiến dịch"
            : item.input.source?.headline ||
              item.campaign?.name ||
              "Chuyển thể bài viết"
        }
        detail={(item) => (
          <ArtifactDetail item={item} refresh={resources.refresh} />
        )}
        action={
          editor && (
            <CreateButton
              title={report ? "Tạo báo cáo" : "Tạo phiên bản"}
              onSuccess={() => {
                resources.refresh();
                setMessage(
                  report
                    ? "Đã yêu cầu tạo báo cáo."
                    : "Đã yêu cầu chuyển thể bài viết.",
                );
              }}
              request={(form) => {
                if (report) {
                  if (!form.get("campaignId"))
                    throw new Error("Hãy chọn chiến dịch.");
                  return {
                    path: `/campaigns/${form.get("campaignId")}/report`,
                    body: reportPeriod(form),
                  };
                }
                if (!form.get("postId"))
                  throw new Error("Hãy chọn bài đã duyệt.");
                return { path: `/posts/${form.get("postId")}/repurpose` };
              }}
            >
              {report ? (
                <CampaignFields initialQuery={initialQuery} />
              ) : (
                <RepurposeFields />
              )}
            </CreateButton>
          )
        }
      />
    </>
  );
}

const sections = [
  { id: "campaigns", name: "Chiến dịch", icon: ChartNoAxesCombined },
  { id: "repurpose", name: "Chuyển thể bài viết", icon: CopyPlus },
  { id: "specialty", name: "Báo cáo chuyên đề", icon: MessagesSquare },
];

function Workspace() {
  const [view, setView] = useState("campaigns");
  const campaign = useSearchParams().get("campaign") ?? "";
  return (
    <>
      <div
        className={`tabs ${styles.tabs}`}
        role="group"
        aria-label="Nội dung báo cáo"
      >
        {sections.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            aria-pressed={view === id}
            className={view === id ? "active" : ""}
            onClick={() => setView(id)}
          >
            <Icon size={17} aria-hidden />
            {name}
          </button>
        ))}
      </div>
      {view === "specialty" ? (
        <SpecialtyReports />
      ) : (
        <Artifacts
          key={view + campaign}
          report={view === "campaigns"}
          initialQuery={view === "campaigns" ? campaign : ""}
        />
      )}
    </>
  );
}

export default function InsightsPage() {
  return (
    <>
      <PageTitle title="Chuyển thể & báo cáo" />
      <Suspense fallback={<p role="status">Đang tải…</p>}>
        <Workspace />
      </Suspense>
    </>
  );
}
